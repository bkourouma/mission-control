import { apiHandler } from "@/lib/http";
import { getAuditIssues } from "@/lib/seo/audit/score-issues";
import { resolveExportContext } from "../context";
import { buildCsv, csvResponse, exportFilename } from "../csv";
import { PROBLEMS_HEADERS, problemsToRows } from "../rows";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/audit/export/problemes">;

/** CSV de TOUS les problèmes de l'audit : `?audit=` (défaut : dernier audit réussi). Sans audit : seulement l'en-tête. */
export const GET = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const { auditId, domain } = await resolveExportContext(siteId, new URL(req.url).searchParams);
  const issues = auditId ? (await getAuditIssues(siteId, { auditId })).issues : [];
  return csvResponse(buildCsv(PROBLEMS_HEADERS, problemsToRows(issues)), exportFilename(domain, "problemes"));
});
