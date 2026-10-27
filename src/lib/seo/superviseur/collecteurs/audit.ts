import { prisma } from "@/lib/db";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { getAuditIssues, listIssuePages, type IssueSummary } from "@/lib/seo/audit/score-issues";
import type { RecommendationCandidate, RecommendationEffort, RecommendationPriority } from "../types";
import { keyOf } from "../empreinte";
import { changedSince, unchangedResult, type CollectContext, type Collector } from "./types";

/**
 * Collecteur « AUDIT » : une candidate par contrôle en problème du dernier audit terminé (non purgé).
 * Les remarques (niveau NOTICE) sont ignorées : trop nombreuses pour une boîte de réception.
 */

/** Vrai pour déposer aussi les remarques (niveau NOTICE) ; faux par défaut. */
export const INCLURE_REMARQUES = false;

/** Nombre d'adresses d'exemple jointes au détail. */
const ADRESSES_EXEMPLES = 5;

const PRIORITE: Record<string, RecommendationPriority> = { ERROR: "HIGH", WARNING: "MEDIUM", NOTICE: "LOW" };
const RANG: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const NIVEAU: Record<string, string> = { ERROR: "Erreur", WARNING: "Avertissement", NOTICE: "Remarque" };

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`;

function effortOf(issue: IssueSummary): RecommendationEffort {
  if (issue.scope === "site") return "MEDIUM";
  if (issue.pageCount <= 5) return "SMALL";
  if (issue.pageCount <= 50) return "MEDIUM";
  return "LARGE";
}

/**
 * Les problèmes d'un audit changent aussi sans nouvel audit : une réévaluation des contrôles réécrit les problèmes sans toucher à la date
 * de l'audit. Sont donc relus : une réévaluation en cours (`recalculating`), un contrôle personnalisé ou des réglages d'audit modifiés
 * depuis `since`. Limite connue : la modification du niveau ou de l'activation d'un contrôle du catalogue (SiteCheckOverride) n'a pas de date ;
 * elle n'est vue que si sa réévaluation est encore en cours, ou au prochain passage à la demande.
 */
async function auditChanged(ctx: CollectContext, auditDate: Date | null, recalculating: boolean): Promise<boolean> {
  if (ctx.since === null || recalculating || changedSince(auditDate, ctx.since)) return true;
  const where = { siteId: ctx.site.id, updatedAt: { gt: ctx.since } };
  const [custom, settings] = await Promise.all([prisma.siteCustomCheck.count({ where }), prisma.siteAuditSettings.count({ where })]);
  return custom + settings > 0;
}

export const collecteAudit: Collector = async (ctx) => {
  const { audit, issues, recalculating } = await getAuditIssues(ctx.site.id);
  if (!audit) return { source: "AUDIT", unchanged: false, candidates: [] };
  if (!(await auditChanged(ctx, audit.finishedAt ?? audit.startedAt, recalculating))) return unchangedResult("AUDIT");

  const retenus = issues.filter((i) => PRIORITE[i.severity] !== undefined && (INCLURE_REMARQUES || i.severity !== "NOTICE"));
  const candidates: RecommendationCandidate[] = [];
  const pages = new Map<string, number>();

  for (const issue of retenus) {
    const def = issue.isCustom ? undefined : getCheck(issue.checkId);
    const exemples = await listIssuePages(ctx.site.id, { auditId: audit.id, checkId: issue.checkId, pageSize: ADRESSES_EXEMPLES });
    const adresses = exemples.rows.map((r) => r.url).filter((u): u is string => !!u);

    const lignes: string[] = [];
    if (def) lignes.push(def.explanation, `Comment corriger : ${def.howToFix}`);
    else lignes.push(`Contrôle personnalisé « ${issue.label} » : des pages correspondent au filtre enregistré.`);
    if (adresses.length > 0) lignes.push(`Exemples : ${adresses.join(", ")}`);

    const niveau = NIVEAU[issue.severity];
    const rationale =
      issue.scope === "site"
        ? `Problème portant sur le site entier (niveau ${niveau})`
        : `${pluriel(issue.count, "occurrence")} sur ${pluriel(issue.pageCount, "page")} (niveau ${niveau})`;

    pages.set(issue.checkId, issue.pageCount);
    candidates.push({
      siteId: ctx.site.id,
      source: "AUDIT",
      key: keyOf(issue.checkId),
      sourceRef: issue.checkId,
      title: issue.scope === "site" ? issue.label : `${issue.label} (${pluriel(issue.pageCount, "page")})`,
      detail: lignes.join("\n"),
      rationale,
      pageUrl: issue.pageCount === 1 && adresses.length === 1 ? adresses[0] : null,
      priority: PRIORITE[issue.severity],
      effort: effortOf(issue),
      kind: issue.scope === "site" && issue.report === "https" ? "EXTERNAL_MANUAL" : "CODE",
    });
  }

  candidates.sort(
    (a, b) => RANG[a.priority ?? "LOW"] - RANG[b.priority ?? "LOW"] || (pages.get(b.sourceRef ?? "") ?? 0) - (pages.get(a.sourceRef ?? "") ?? 0),
  );
  return { source: "AUDIT", unchanged: false, candidates };
};
