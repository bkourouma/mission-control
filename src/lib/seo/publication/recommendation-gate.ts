/**
 * Garde-fou de publication appliqué aux recommandations de code (PR GitHub) avant fusion.
 *
 * Service en LECTURE SEULE sur Prisma (aucune écriture DB, aucun appel WordPress, aucun appel DataForSEO).
 * Relie `SeoRecommendation` / `SeoEvidence` à `evaluatePublicationBlockers` (PR-4) en gérant l'exception des PR correctrices
 * (issues d'un constat d'audit ou d'une alerte) dont la prévisualisation locale (`smoke.mjs`) est verte.
 *
 * Il ne s'appuie que sur les preuves enregistrées : il ne lit ni le site ni GitHub. Une prévisualisation ne prouve quelque chose que pour
 * le commit testé (`integrationSha`) : inconnu (ancien relais, nouveau commit) ou différent de `headSha`, elle est tenue pour périmée.
 */
import { prisma } from "@/lib/db";
import { maskAndClip } from "@/lib/seo/superviseur/masque";
import type { IntegrationState, Recommendation, RecommendationStatus } from "@/lib/seo/superviseur/types";
import { unblockAdvice } from "./advice";
import { CORRECTIVE_SOURCES, evaluatePublicationBlockers, isWholeSiteBlock, resolveTargetUrl } from "./blockers";
import { loadSiteEvidence, siteOriginOf, type SiteEvidence } from "./site-evidence";
import type { PublicationBlockersReport } from "./types";

/** Statuts PR ouverts sur lesquels le détail expose le garde-fou technique avant fusion. */
export const PR_GATE_STATUSES: readonly RecommendationStatus[] = [
  "PR_OPEN",
  "INTEGRATED",
  "READY_TO_MERGE",
  "VERIFYING",
];

/** Préfixe posé par `pr-status.ts` quand la prévisualisation locale (`smoke.mjs`) échoue. */
const INTEGRATION_ERROR_PREFIX = "Test d'intégration : ";

/** Problèmes cités au plus dans un message : il doit tenir dans une ligne du journal avec le conseil. */
const SHOWN_BLOCKERS = 2;

export type RecommendationForGate = Pick<
  Recommendation,
  "id" | "siteId" | "kind" | "status" | "source" | "sourceRef" | "pageUrl" | "integrationState" | "integrationSha" | "lastError"
>;

/**
 * Contrôle corrigé par une recommandation issue d'une alerte : `page_error`, ou le contrôle d'audit d'une alerte `new_blocking_issue`.
 * Sans lui, la PR qui répare un problème resterait bloquée par l'alerte qui l'a demandée.
 */
async function checkIdsOfAlert(siteId: string, alertId: string | undefined): Promise<string[]> {
  if (!alertId) return [];
  const alert = await prisma.seoAlert.findFirst({ where: { id: alertId, siteId }, select: { kind: true, subject: true } });
  if (alert?.kind === "page_error") return ["page_error"];
  return alert?.kind === "new_blocking_issue" ? [alert.subject] : [];
}

/**
 * Extrait les contrôles corrigés par une recommandation : `AUDIT` (`sourceRef` et faits enregistrés dans `SeoEvidence`) ou
 * `ALERT` (alerte d'origine). Renvoie `[]` pour toute autre source.
 */
export async function extractFixedCheckIds(
  rec: Pick<Recommendation, "id" | "siteId" | "source" | "sourceRef">,
): Promise<string[]> {
  if (rec.source === "ALERT") return checkIdsOfAlert(rec.siteId, rec.sourceRef?.trim());
  if (rec.source !== "AUDIT") return [];

  const found = new Set<string>();
  const ref = rec.sourceRef?.trim();
  if (ref) found.add(ref);

  const evidenceRows = await prisma.seoEvidence.findMany({
    where: { recommendationId: rec.id, source: "AUDIT" },
    orderBy: [{ capturedAt: "desc" }, { id: "desc" }],
    take: 5,
    select: { facts: true },
  });

  for (const row of evidenceRows) {
    if (!row.facts) continue;
    try {
      const parsed: unknown = JSON.parse(row.facts);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const facts = parsed as Record<string, unknown>;
      if (typeof facts.checkId === "string" && facts.checkId.trim()) {
        found.add(facts.checkId.trim());
      }
      if (Array.isArray(facts.checkIds)) {
        for (const item of facts.checkIds) {
          if (typeof item === "string" && item.trim()) found.add(item.trim());
        }
      }
    } catch {
      /* JSON de faits invalide ignoré */
    }
  }

  return [...found];
}

/** Vrai uniquement si la prévisualisation locale (`smoke.mjs`) est confirmée verte (`PREVIEW_READY`). */
export function isPreviewGreenForAuditFix(integrationState: IntegrationState | null | undefined): boolean {
  return integrationState === "PREVIEW_READY";
}

export interface PublicationGateOptions {
  /** Horloge de l'appelant, pour juger l'ancienneté de l'audit. */
  now?: Date;
  /** Commit de tête de la PR lu à l'instant sur GitHub. À fournir pour fusionner ; absent pour un simple affichage. */
  headSha?: string;
  /** Preuves du site déjà lues pour plusieurs recommandations. */
  evidence?: SiteEvidence;
}

/**
 * Évalue les blocages techniques avant fusion d'une recommandation de code. Renvoie `null` s'il n'y a rien à évaluer : autre type que
 * `CODE`, ou aucune page précise et aucun échec du site d'essai (cet échec bloque même sans page).
 */
export async function evaluateRecommendationPublicationGate(
  rec: RecommendationForGate,
  options: PublicationGateOptions = {},
): Promise<PublicationBlockersReport | null> {
  if (rec.kind !== "CODE") return null;
  const pageUrl = rec.pageUrl?.trim() || null;
  const buildFailed = rec.integrationState === "BUILD_FAILED";
  const previewFailed = rec.integrationState === "PREVIEW_FAILED";
  if (!pageUrl && !buildFailed && !previewFailed) return null;

  const previewGreen = isPreviewGreenForAuditFix(rec.integrationState);
  const testedSha = rec.integrationSha?.toLowerCase() ?? null;
  const previewValidated = previewGreen && testedSha !== null && (options.headSha === undefined || testedSha === options.headSha.toLowerCase());
  const fixesCheckIds = pageUrl ? await extractFixedCheckIds(rec) : [];
  const evaluate = (previewOk: boolean): Promise<PublicationBlockersReport> =>
    pageUrl
      ? evaluatePublicationBlockers(rec.siteId, pageUrl, {
          recommendationSource: rec.source,
          fixesCheckIds: previewOk ? fixesCheckIds : [],
          previewValidated: previewOk,
          now: options.now,
          evidence: options.evidence,
        })
      : Promise.resolve({ blocked: false, blockers: [], warnings: [], resolvedByPr: [] });
  const report = await evaluate(previewValidated);

  if (previewFailed || buildFailed) {
    const fallbackMessage = buildFailed
      ? "Le site d'essai de cette PR n'a pas pu être construit ou démarré."
      : "Le site d'essai (prévisualisation) de cette PR présente des erreurs.";
    const previewMsg =
      rec.lastError && rec.lastError.startsWith(INTEGRATION_ERROR_PREFIX)
        ? maskAndClip(rec.lastError, 300)
        : fallbackMessage;
    return {
      ...report,
      blocked: true,
      inconclusive: false,
      blockers: [
        ...report.blockers,
        {
          source: "preflight",
          severity: "error",
          code: buildFailed ? "build_failed" : "preview_failed",
          message: previewMsg,
          ...(pageUrl ? { pageUrl } : {}),
        },
      ],
    };
  }

  // PR née d'un audit ou d'une alerte : une personne peut passer outre, sauf si tout le site est fermé à Google.
  if (report.blocked && CORRECTIVE_SOURCES.includes(rec.source)) {
    const withPreview = !previewValidated && fixesCheckIds.length > 0 ? await evaluate(true) : null;
    if (withPreview && !withPreview.blocked) {
      const fixed = new Set(withPreview.resolvedByPr.map((b) => `${b.code}\u0000${b.message}`));
      return {
        ...report,
        override: {
          reason: previewGreen ? "preview_outdated" : "preview_missing",
          previewChecked: false,
          errors: report.blockers.filter((b) => !fixed.has(`${b.code}\u0000${b.message}`)),
        },
      };
    }
    if (!report.blockers.some(isWholeSiteBlock)) {
      return { ...report, override: { reason: "unrelated_errors", previewChecked: previewValidated, errors: report.blockers } };
    }
  }
  return report;
}

/** État « contrôle impossible » : la fusion reste refusée, sans accuser la page. */
export function unavailablePublicationGate(): PublicationBlockersReport {
  return { blocked: true, unavailable: true, blockers: [], warnings: [], resolvedByPr: [] };
}

/**
 * Garde-fou de plusieurs recommandations, pour l'affichage : les preuves d'un site ne sont lues qu'une fois. Ne lève jamais : une
 * évaluation en erreur donne l'état « contrôle impossible ». Une recommandation sans rien à évaluer est absente du résultat.
 */
export async function evaluatePublicationGates(
  recs: readonly RecommendationForGate[],
  options: { now?: Date } = {},
): Promise<Map<string, PublicationBlockersReport>> {
  const gates = new Map<string, PublicationBlockersReport>();
  const bySite = new Map<string, RecommendationForGate[]>();
  for (const rec of recs) {
    if (rec.kind === "CODE") bySite.set(rec.siteId, [...(bySite.get(rec.siteId) ?? []), rec]);
  }
  for (const [siteId, siteRecs] of bySite) {
    const failed = (ids: readonly RecommendationForGate[], err: unknown): void => {
      console.error(maskAndClip(`Garde-fou de publication : évaluation impossible (${err instanceof Error ? err.message : String(err)}).`, 300));
      for (const rec of ids) gates.set(rec.id, unavailablePublicationGate());
    };
    let evidence: SiteEvidence | undefined;
    try {
      const pages = siteRecs.flatMap((r) => (r.pageUrl?.trim() ? [r.pageUrl] : []));
      const site = pages.length > 0
        ? await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, scope: true, scopeValue: true } })
        : null;
      if (site) evidence = await loadSiteEvidence(site, pages.map((p) => resolveTargetUrl(p, siteOriginOf(site))));
    } catch (err) {
      failed(siteRecs, err);
      continue;
    }
    for (const rec of siteRecs) {
      try {
        const gate = await evaluateRecommendationPublicationGate(rec, { ...options, evidence });
        if (gate) gates.set(rec.id, gate);
      } catch (err) {
        failed([rec], err);
      }
    }
  }
  return gates;
}

/** Phrase claire en français : les blocages techniques qui empêchent la fusion d'une PR, et quoi faire pour la débloquer. */
export function formatPublicationBlockersMessage(
  report: PublicationBlockersReport,
  prNumber?: number | null,
): string {
  const count = report.blockers.length;
  const preview = report.blockers
    .slice(0, SHOWN_BLOCKERS)
    .map((b) => maskAndClip(b.message.replace(/\.$/, ""), 120))
    .join(" ; ");
  const more = count > SHOWN_BLOCKERS ? ` et ${count - SHOWN_BLOCKERS} autre(s)` : "";
  const advice = unblockAdvice(report);
  const todo = advice ? ` ${advice}` : "";
  const pr = prNumber ? ` de la PR n°${prNumber}` : "";
  if (report.inconclusive) {
    return `Fusion${pr} en attente : page à recontrôler, le contrôle n'a pas pu aboutir (rien ne prouve que la page soit cassée) : ${preview}${more}.${todo}`;
  }
  const plural = count > 1 ? "s" : "";
  return `Fusion${pr} bloquée par ${count} problème${plural} technique${plural} ouvert${plural} : ${preview}${more}.${todo}`;
}
