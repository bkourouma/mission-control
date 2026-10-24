import { apiHandler, HttpError } from "@/lib/http";
import { jsonNoStore, resolveReadableAudit, textParam } from "@/lib/seo/audit/score-route";
import { parseStructuredQuery } from "@/components/seo/audit/structured/structured-logic";
import { listStructuredIssues } from "../queries";

export const dynamic = "force-dynamic";

/** Constats filtrés et paginés : `?audit=&type=&gravite=&syntaxe=&page=&numero=&taille=` (200 au plus par page). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/donnees-structurees/problemes">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const parsed = parseStructuredQuery(sp);
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  const { query } = parsed;
  const audit = await resolveReadableAudit(siteId, textParam(sp, "audit"));
  if (!audit) return jsonNoStore({ audit: null, total: 0, page: query.pageNumber, pageSize: query.pageSize, rows: [] });
  const { total, rows } = await listStructuredIssues(audit.id, query);
  return jsonNoStore({ audit: audit.id, total, page: query.pageNumber, pageSize: query.pageSize, rows });
});
