/**
 * Évaluateur des alertes de l'audit : nouveau problème bloquant (new_blocking_issue). Compare le dernier audit terminé du site
 * au précédent (compareAudits) ; ne modifie jamais la base.
 *
 * Une alerte par audit et par contrôle de gravité « ERROR » qui a de nouvelles pages touchées. Gravité de l'alerte :
 * critique si le score de santé a baissé entre les deux audits (le problème pèse déjà sur la santé du site), sinon avertissement.
 */
import { compareAudits, listComparedIssuePages, type AuditComparison, type CheckComparison } from "@/lib/seo/audit/compare";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { EMPTY_EVALUATION, type AlertCandidate, type EvalInput, type EvaluationResult, type OpenAlertRef } from "./eval-types";
import { newBlockingIssueKey, type AlertSeverity } from "./types";

/** Nombre maximal d'adresses listées dans une alerte. */
export const AUDIT_ALERT_MAX_PAGES = 10;

/** Libellé français d'un contrôle (repli sur l'identifiant s'il n'est pas au catalogue). */
export function checkLabel(checkId: string): string {
  return getCheck(checkId)?.label ?? checkId;
}

/** Critique si le score de santé a baissé entre les deux audits, sinon avertissement. */
export function auditAlertSeverity(scoreDelta: number | null): AlertSeverity {
  return scoreDelta !== null && scoreDelta < 0 ? "critical" : "warning";
}

/** Contrôles bloquants (ERROR) qui ont de nouvelles pages touchées. */
export function newBlockingChecks(checks: CheckComparison[]): CheckComparison[] {
  return checks.filter((c) => c.severity === "ERROR" && c.newCount > 0);
}

/**
 * Alertes ouvertes (pour d'autres audits) à garder : leur contrôle est encore en erreur dans le dernier audit
 * (pages nouvelles ou inchangées). Les contrôles corrigés ne sont pas gardés.
 */
export function stillFailingKeys(checks: CheckComparison[], openAlerts: OpenAlertRef[], candidateKeys: ReadonlySet<string>): string[] {
  const failing = new Set(checks.filter((c) => c.severity === "ERROR" && c.newCount + c.unchangedCount > 0).map((c) => c.checkId));
  return openAlerts
    .filter((a) => a.kind === "new_blocking_issue" && !candidateKeys.has(a.dedupKey) && failing.has(a.subject))
    .map((a) => a.dedupKey);
}

/** Titre français d'une alerte. */
export function blockingIssueTitle(checkId: string, pages: number): string {
  const touched = pages === 1 ? "1 page touchée" : `${pages} pages touchées`;
  return `Nouveau problème bloquant : ${checkLabel(checkId)} (${touched})`;
}

async function candidateFor(siteId: string, cmp: AuditComparison, check: CheckComparison): Promise<AlertCandidate> {
  const paged = await listComparedIssuePages(siteId, { checkId: check.checkId, kind: "new", toAuditId: cmp.to.id, fromAuditId: cmp.from.id, page: 1, pageSize: AUDIT_ALERT_MAX_PAGES });
  const siteWide = getCheck(check.checkId)?.scope === "site";
  const note = siteWide ? "Problème touchant l'ensemble du site." : `${check.newCount} ${check.newCount === 1 ? "page touchée" : "pages touchées"}`;
  return {
    dedupKey: newBlockingIssueKey({ siteId, auditId: cmp.to.id, checkId: check.checkId }),
    kind: "new_blocking_issue",
    subject: check.checkId,
    title: blockingIssueTitle(check.checkId, check.newCount),
    detail: {
      after: check.newCount,
      unit: "page",
      items: paged.urls.map((url) => ({ label: url.slice(0, 300) })),
      note,
    },
    severity: auditAlertSeverity(cmp.score.delta),
  };
}

/**
 * Évalue le dernier audit terminé du site contre le précédent. Aucun audit, un seul audit, ou un audit dont le détail est
 * purgé : aucune alerte (les alertes ouvertes seront résolues).
 */
export async function evaluateAuditAlerts(input: EvalInput): Promise<EvaluationResult> {
  const { site, settings } = input;
  if (!settings.enabled || !settings.newBlockingIssue) return EMPTY_EVALUATION;

  let cmp: AuditComparison;
  try {
    cmp = await compareAudits(site.id);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    // Aucun audit terminé du tout (ex. historique supprimé) : la donnée manque, les alertes ouvertes restent ouvertes.
    // Un audit unique ou purgé, lui, résout : la situation ne peut plus être constatée.
    const finished = await prisma.siteAudit.count({ where: { siteId: site.id, status: "SUCCESS" } });
    if (finished === 0) return { candidates: [], keepKeys: input.openAlerts.filter((a) => a.kind === "new_blocking_issue").map((a) => a.dedupKey) };
    return EMPTY_EVALUATION;
  }

  const candidates: AlertCandidate[] = [];
  for (const check of newBlockingChecks(cmp.checks)) candidates.push(await candidateFor(site.id, cmp, check));
  const keepKeys = stillFailingKeys(cmp.checks, input.openAlerts, new Set(candidates.map((c) => c.dedupKey)));
  return { candidates, keepKeys };
}
