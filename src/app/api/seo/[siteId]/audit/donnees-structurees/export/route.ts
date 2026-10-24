import { apiHandler, HttpError } from "@/lib/http";
import { prisma } from "@/lib/db";
import { resolveExportContext } from "../../export/context";
import { buildCsv, contentDisposition, type CellValue } from "../../export/csv";
import { MAX_EXPORT_ROWS, truncationRow } from "../../export/rows";
import { parseStructuredQuery, STRUCTURED_CSV_HEADERS, structuredCsvRows } from "@/components/seo/audit/structured/structured-logic";
import { STRUCTURED_ISSUE_ORDER, STRUCTURED_ISSUE_SELECT, structuredIssueWhere, toIssueView } from "../queries";

export const dynamic = "force-dynamic";

/** Nom sûr : « donnees-structurees-<domaine>-AAAA-MM-JJ.csv » ([a-z0-9-] uniquement). */
function filename(domain: string, now: Date = new Date()): string {
  const slug =
    domain
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "site";
  return `donnees-structurees-${slug}-${now.toISOString().slice(0, 10)}.csv`;
}

/** CSV de tous les constats filtrés : `?audit=&type=&gravite=&syntaxe=&page=` ; 50 000 lignes au plus (mention finale et `X-Export-Truncated: 1`). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/donnees-structurees/export">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const parsed = parseStructuredQuery(sp);
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  const { auditId, domain } = await resolveExportContext(siteId, sp);
  const found = auditId
    ? await prisma.auditStructuredIssue.findMany({
        where: await structuredIssueWhere(auditId, parsed.query),
        orderBy: STRUCTURED_ISSUE_ORDER,
        take: MAX_EXPORT_ROWS + 1,
        select: STRUCTURED_ISSUE_SELECT,
      })
    : [];
  const truncated = found.length > MAX_EXPORT_ROWS;
  const lines: CellValue[][] = structuredCsvRows(found.slice(0, MAX_EXPORT_ROWS).map(toIssueView));
  if (truncated) lines.push(truncationRow());
  const headers: Record<string, string> = {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": contentDisposition(filename(domain)),
    "Cache-Control": "no-store",
  };
  if (truncated) headers["X-Export-Truncated"] = "1";
  return new Response(buildCsv(STRUCTURED_CSV_HEADERS, lines), { status: 200, headers });
});
