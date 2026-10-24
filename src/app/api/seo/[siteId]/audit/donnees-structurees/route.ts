import { prisma } from "@/lib/db";
import { apiHandler } from "@/lib/http";
import { jsonNoStore, resolveReadableAudit, textParam } from "@/lib/seo/audit/score-route";
import { buildTypeSummary, STRUCTURED_OLD_AUDIT_MESSAGE } from "@/components/seo/audit/structured/structured-logic";
import type { StructuredSeverity } from "@/lib/seo/audit/structured-types";

export const dynamic = "force-dynamic";

/** Document sans élément tel que l'écrit `serializeSchemaDoc` : page lue, aucune donnée structurée. */
const EMPTY_ITEMS = '"items":[],"truncated":false';
/** Borne de lecture (une ligne légère par page) pour la synthèse par type. */
const MAX_PAGES_READ = 200_000;

function parseTypes(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

/** Synthèse : `?audit=` (défaut : dernier audit réussi). Aucune page avec `schemaItems` : audit ancien (`hasDetail` faux, `message`). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/donnees-structurees">) => {
  const { siteId } = await ctx.params;
  const audit = await resolveReadableAudit(siteId, textParam(new URL(req.url).searchParams, "audit"));
  if (!audit) return jsonNoStore({ audit: null, hasDetail: false, pagesWithData: 0, pagesWithoutData: 0, errors: 0, warnings: 0, types: [] });
  const auditId = audit.id;
  const [read, withoutData, bySeverity, byPageType, typedPages] = await Promise.all([
    prisma.auditPage.count({ where: { auditId, schemaItems: { not: null } } }),
    prisma.auditPage.count({ where: { auditId, schemaItems: { contains: EMPTY_ITEMS } } }),
    prisma.auditStructuredIssue.groupBy({ by: ["severity"], where: { auditId }, _count: { _all: true } }),
    prisma.auditStructuredIssue.groupBy({ by: ["pageId", "type", "severity"], where: { auditId }, _count: { _all: true } }),
    prisma.auditPage.findMany({ where: { auditId, schemaTypes: { not: "[]" } }, select: { id: true, schemaTypes: true }, take: MAX_PAGES_READ }),
  ]);

  const count = (s: StructuredSeverity) => bySeverity.find((g) => g.severity === s)?._count._all ?? 0;
  const issues = byPageType.flatMap((g) =>
    Array.from({ length: g._count._all }, () => ({ pageId: g.pageId, type: g.type, severity: (g.severity === "error" ? "error" : "warning") as StructuredSeverity })),
  );
  const types = buildTypeSummary(
    typedPages.map((p) => ({ pageId: p.id, types: parseTypes(p.schemaTypes) })),
    issues,
  );
  const hasDetail = read > 0;
  return jsonNoStore({
    audit: auditId,
    hasDetail,
    pagesWithData: Math.max(0, read - withoutData),
    pagesWithoutData: withoutData,
    errors: count("error"),
    warnings: count("warning"),
    types: hasDetail ? types : [],
    ...(hasDetail ? {} : { message: STRUCTURED_OLD_AUDIT_MESSAGE }),
  });
});
