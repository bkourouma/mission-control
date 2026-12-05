import { apiHandler } from "@/lib/http";
import { getAuditIssues } from "@/lib/seo/audit/score-issues";
import { enumParam, jsonNoStore, textParam } from "@/lib/seo/audit/score-route";
import { AUDIT_REPORT_IDS, AUDIT_SEVERITIES } from "@/lib/seo/audit/types";

export const dynamic = "force-dynamic";

/**
 * Problèmes de l'audit lisible (`?audit=&rapport=&niveau=ERROR|WARNING|NOTICE&tri=impact|gravite`).
 * Tri par défaut : `impact` (impressions Search Console) si le site a des données, `gravite` (niveau puis nombre) sinon.
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/issues">) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const report = enumParam(sp, "rapport", AUDIT_REPORT_IDS);
  const severity = enumParam(sp, "niveau", AUDIT_SEVERITIES);
  const tri = enumParam(sp, "tri", ["impact", "gravite"] as const);
  const sort = tri === undefined ? undefined : tri === "impact" ? "impact" : "severity";
  return jsonNoStore(await getAuditIssues(siteId, { auditId: textParam(sp, "audit"), report, severity, sort }));
});
