import { prisma } from "@/lib/db";
import { apiHandler, HttpError } from "@/lib/http";
import { jsonNoStore, requiredParam, resolveReadableAudit, textParam } from "@/lib/seo/audit/score-route";
import { parseSchemaDoc } from "@/lib/seo/audit/structured-doc";
import { describeSchemaDoc } from "@/components/seo/audit/structured/structured-logic";
import { STRUCTURED_ISSUE_ORDER, STRUCTURED_ISSUE_SELECT, toIssueView } from "../queries";

export const dynamic = "force-dynamic";

const URL_MAX = 2000;
/** Les constats d'une page sont plafonnés à 40 à l'écriture ; borne de sécurité en lecture. */
const ISSUES_MAX = 500;

/** Détail d'UNE page : `?audit=&url=` (adresse exacte telle que dans l'audit, 2000 caractères au plus). */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/donnees-structurees/page">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const url = requiredParam(sp, "url");
  if (url.length > URL_MAX) throw new HttpError(400, `L'adresse est trop longue (${URL_MAX} caractères au plus).`);
  const audit = await resolveReadableAudit(siteId, textParam(sp, "audit"));
  const page = audit
    ? await prisma.auditPage.findFirst({ where: { auditId: audit.id, url }, select: { id: true, schemaItems: true, schemaInvalidCount: true } })
    : null;
  if (!audit || !page) throw new HttpError(404, "Page inconnue dans cet audit.");
  const doc = parseSchemaDoc(page.schemaItems);
  const rows = await prisma.auditStructuredIssue.findMany({
    where: { auditId: audit.id, pageId: page.id },
    orderBy: STRUCTURED_ISSUE_ORDER,
    take: ISSUES_MAX,
    select: STRUCTURED_ISSUE_SELECT,
  });
  return jsonNoStore({
    audit: audit.id,
    url,
    hasDetail: page.schemaItems !== null,
    items: describeSchemaDoc(doc),
    issues: rows.map(toIssueView),
    truncated: doc?.truncated ?? false,
    schemaInvalidCount: page.schemaInvalidCount,
  });
});
