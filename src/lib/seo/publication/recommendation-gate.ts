/**
 * Garde-fou de publication appliqué aux recommandations de code (PR GitHub) avant fusion.
 *
 * Service en LECTURE SEULE sur Prisma (aucune écriture DB, aucun appel WordPress, aucun appel DataForSEO).
 * Relie `SeoRecommendation` / `SeoEvidence` à `evaluatePublicationBlockers` (PR-4) en gérant l'exception
 * des PR correctrices `AUDIT` dont la prévisualisation locale (`smoke.mjs`) est verte.
 */
import { prisma } from "@/lib/db";
import { maskAndClip } from "@/lib/seo/superviseur/masque";
import type { IntegrationState, Recommendation, RecommendationStatus } from "@/lib/seo/superviseur/types";
import { evaluatePublicationBlockers } from "./blockers";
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

export type RecommendationForGate = Pick<
  Recommendation,
  "id" | "siteId" | "kind" | "status" | "source" | "sourceRef" | "pageUrl" | "integrationState" | "lastError"
>;

/**
 * Extrait les `checkId` d'audit corrigés par une recommandation `AUDIT` depuis `sourceRef`
 * et les faits enregistrés dans `SeoEvidence`. Renvoie `[]` pour toute autre source.
 */
export async function extractFixedCheckIds(
  rec: Pick<Recommendation, "id" | "source" | "sourceRef">,
): Promise<string[]> {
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

/**
 * Évalue les blocages techniques avant fusion pour une recommandation ciblant une page (`rec.pageUrl`).
 * Renvoie `null` si la recommandation n'est pas de type `CODE` ou ne cible aucune page précise.
 */
export async function evaluateRecommendationPublicationGate(
  rec: RecommendationForGate,
): Promise<PublicationBlockersReport | null> {
  if (rec.kind !== "CODE") return null;
  const pageUrl = rec.pageUrl?.trim();
  if (!pageUrl) return null;

  const fixesCheckIds = await extractFixedCheckIds(rec);
  const previewFailed = rec.integrationState === "PREVIEW_FAILED";
  const buildFailed = rec.integrationState === "BUILD_FAILED";
  const allowAuditFix =
    rec.source === "AUDIT" && fixesCheckIds.length > 0 && isPreviewGreenForAuditFix(rec.integrationState);

  const report = await evaluatePublicationBlockers(
    rec.siteId,
    pageUrl,
    allowAuditFix
      ? { recommendationSource: rec.source, fixesCheckIds }
      : { recommendationSource: rec.source },
  );

  if (previewFailed || buildFailed) {
    const fallbackMessage = buildFailed
      ? "La construction ou le démarrage de la prévisualisation locale de cette PR a échoué."
      : "La prévisualisation locale (smoke) de cette PR est en échec.";
    const previewMsg =
      rec.lastError && rec.lastError.startsWith(INTEGRATION_ERROR_PREFIX)
        ? maskAndClip(rec.lastError, 300)
        : fallbackMessage;
    return {
      blocked: true,
      blockers: [
        ...report.blockers,
        {
          source: "preflight",
          severity: "error",
          code: buildFailed ? "build_failed" : "preview_failed",
          message: previewMsg,
          pageUrl,
        },
      ],
      warnings: report.warnings,
      resolvedByPr: report.resolvedByPr,
    };
  }

  return report;
}

/** Phrase claire en français listant les blocages techniques qui empêchent la fusion d'une PR. */
export function formatPublicationBlockersMessage(
  report: PublicationBlockersReport,
  prNumber?: number | null,
): string {
  const count = report.blockers.length;
  const preview = report.blockers
    .slice(0, 3)
    .map((b) => maskAndClip(b.message.replace(/\.$/, ""), 160))
    .join(" ; ");
  const more = count > 3 ? ` et ${count - 3} autre(s)` : "";
  const pr = prNumber ? ` de la PR n°${prNumber}` : "";
  const plural = count > 1 ? "s" : "";
  return `Fusion${pr} bloquée par ${count} problème${plural} technique${plural} ouvert${plural} : ${preview}${more}.`;
}
