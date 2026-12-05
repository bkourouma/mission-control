import { apiHandler } from "@/lib/http";
import { listIssuePages } from "@/lib/seo/audit/score-issues";
import { loadGscMetricsForAudit } from "@/lib/seo/audit/gsc-impact";
import { requiredParam } from "@/lib/seo/audit/score-route";
import { resolveExportContext } from "../context";
import { buildCsv, csvResponse, exportFilename } from "../csv";
import { CHECK_PAGES_HEADERS, collectPaged, issuePagesToRows, truncationRow } from "../rows";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/audit/export/pages-controle">;

/**
 * CSV de toutes les pages concernées par un contrôle : `?controle=<checkId>&audit=`. Lecture par pages de 200,
 * plafonnée à 50 000 lignes (dernière ligne de mention et en-tête `X-Export-Truncated: 1`).
 */
export const GET = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const checkId = requiredParam(sp, "controle");
  const { auditId, domain } = await resolveExportContext(siteId, sp);
  // Métriques Search Console chargées UNE fois pour tous les paquets de 200 lignes.
  const gscMetrics = auditId ? await loadGscMetricsForAudit(siteId, auditId) : undefined;
  const found = auditId
    ? await collectPaged((page, pageSize) => listIssuePages(siteId, { auditId, checkId, page, pageSize, gscMetrics }))
    : { rows: [], truncated: false, total: 0 };
  const rows = issuePagesToRows(found.rows);
  if (found.truncated) rows.push(truncationRow());
  return csvResponse(buildCsv(CHECK_PAGES_HEADERS, rows), exportFilename(domain, "pages-controle"), found.truncated);
});
