/**
 * Chargeur de la synthèse imprimable : lit directement la couche serveur de l'audit (jamais par HTTP) et assemble la vue.
 * Aucun JSX ici ; les erreurs du moteur (404, 409) deviennent des résultats, jamais des plantages.
 */
import { buildSyntheseView } from "@/components/seo/audit/synthese/synthese-build";
import type { SyntheseState } from "@/components/seo/audit/synthese/synthese-document";
import { extractPartialAudit } from "@/components/seo/audit/overview/overview-logic";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { listAuditHistory } from "@/lib/seo/audit/compare";
import { getAuditIssues, getIssueCountsByReport, loadResponseTimeDistribution } from "@/lib/seo/audit/score-issues";
import { getSpeedSummary } from "@/lib/seo/speed/read";

export type SyntheseResult = { kind: "not-found" } | { kind: "state"; state: SyntheseState };

const ERROR_TEXT = "La synthèse n'a pas pu être préparée pour le moment. Réessayez dans un instant.";

export async function loadSynthese(siteId: string, auditId: string | undefined): Promise<SyntheseResult> {
  try {
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { name: true, domain: true } });
    if (!site) return { kind: "not-found" };

    const issues = await getAuditIssues(siteId, { auditId });
    const audit = issues.audit;
    if (!audit) return { kind: "state", state: { kind: "empty" } };

    const [reports, responseTime, history, speed, facts] = await Promise.all([
      getIssueCountsByReport(siteId, { auditId: audit.id }),
      loadResponseTimeDistribution(audit.id),
      listAuditHistory(siteId, 50),
      getSpeedSummary(siteId).catch(() => null), // la vitesse est facultative : son échec n'empêche pas la synthèse
      prisma.siteAudit.findFirst({ where: { id: audit.id, siteId }, select: { siteFacts: true } }),
    ]);
    const view = buildSyntheseView({
      site,
      audit,
      issues: issues.issues,
      reports: reports.reports,
      responseTime,
      history,
      speedDevices: speed ? speed.devices : null,
      linksTruncated: issues.linksTruncated,
      partialAudit: extractPartialAudit(facts?.siteFacts),
      now: new Date(),
    });
    return { kind: "state", state: { kind: "ok", view, recalculating: issues.recalculating || reports.recalculating } };
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return { kind: "not-found" };
    if (err instanceof HttpError && err.status === 409) return { kind: "state", state: { kind: "message", text: err.message } };
    console.error("[synthese]", err);
    return { kind: "state", state: { kind: "message", text: ERROR_TEXT } };
  }
}
