/**
 * Chargeur serveur de l'écran « Problèmes » : lit directement les fonctions de `src/lib/seo/audit/*` (aucun HTTP) et
 * renvoie des données sérialisables. Aucune erreur technique ne remonte : un 409 donne le message du serveur tel quel,
 * un 404 devient « site introuvable », le reste un échec générique.
 */
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { listChecks } from "@/lib/seo/audit/checks-logic-settings";
import { listAuditHistory } from "@/lib/seo/audit/compare";
import { listCustomChecks } from "@/lib/seo/audit/custom-checks";
import { getAuditIssues } from "@/lib/seo/audit/score-issues";
import { issueToRowView } from "../mappers";
import { checkStateToView } from "./check-settings-logic";
import { customCheckToView } from "./custom-checks-logic";
import type { ProblemsLoad } from "./problems-logic";

export async function loadProblems(siteId: string): Promise<ProblemsLoad> {
  try {
    // Lecture sans filtre : les compteurs de l'en-tête restent ceux de l'audit entier, les filtres de l'adresse s'appliquent à l'écran.
    const [result, checks, custom, history] = await Promise.all([getAuditIssues(siteId), listChecks(siteId), listCustomChecks(siteId), listAuditHistory(siteId, 2)]);
    if (!result.audit) {
      // Aucun audit lisible : tous les audits réussis sont purgés (détails supprimés) ou aucun audit n'a abouti.
      const done = await prisma.siteAudit.findFirst({ where: { siteId, status: "SUCCESS" }, select: { id: true } });
      return done ? { kind: "purged" } : { kind: "no-audit" };
    }
    // Même lecture que la Vue d'ensemble : l'audit précédent est la première entrée de l'historique qui n'est pas l'audit affiché.
    const auditId = result.audit.id;
    const previous = history.find((h) => h.id !== auditId) ?? null;
    return {
      kind: "ready",
      data: {
        siteId,
        auditId: result.audit.id,
        recalculating: result.recalculating,
        linksTruncated: result.linksTruncated,
        issues: result.issues.map(issueToRowView),
        impact: result.impact,
        sort: result.sort,
        totals: result.totals,
        previousCounts: previous ? { error: previous.errorCount, warning: previous.warningCount, notice: previous.noticeCount } : null,
        checks: checks.map(checkStateToView),
        customChecks: custom.map(customCheckToView),
      },
    };
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.status === 409) return { kind: "unavailable", message: e.message };
      if (e.status === 404) return { kind: "not-found" };
    }
    return { kind: "failed" };
  }
}
