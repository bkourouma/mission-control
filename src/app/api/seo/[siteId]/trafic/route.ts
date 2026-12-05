import type { NextRequest } from "next/server";
import { apiHandler, notFound } from "@/lib/http";
import { parsePeriodParams } from "@/lib/seo/period";
import { loadTrafficReport, resolveTrafficPeriodWithEnd } from "@/lib/seo/traffic";

export const dynamic = "force-dynamic";

/** Rapport « Trafic organique » (Search Console + GA4, lus en base) : `?periode=28d&comparer=1`. */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/trafic">) => {
  const { siteId } = await ctx.params;
  const state = parsePeriodParams(req.nextUrl.searchParams);
  const { period, lastDays } = await resolveTrafficPeriodWithEnd(siteId, state);
  const report = await loadTrafficReport(siteId, period, { knownLastDays: lastDays });
  if (!report) throw notFound("Site");
  return Response.json(report);
});
