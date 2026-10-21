import { apiHandler } from "@/lib/http";
import { getAuditIssues } from "@/lib/seo/audit/score-issues";
import { enumParam, jsonNoStore, textParam } from "@/lib/seo/audit/score-route";
import { AUDIT_REPORT_IDS, AUDIT_SEVERITIES } from "@/lib/seo/audit/types";

export const dynamic = "force-dynamic";

/** Problèmes de l'audit lisible (`?audit=&rapport=&niveau=ERROR|WARNING|NOTICE`), triés par niveau puis nombre. */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/issues">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const report = enumParam(sp, "rapport", AUDIT_REPORT_IDS);
  const severity = enumParam(sp, "niveau", AUDIT_SEVERITIES);
  return jsonNoStore(await getAuditIssues(siteId, { auditId: textParam(sp, "audit"), report, severity }));
});
