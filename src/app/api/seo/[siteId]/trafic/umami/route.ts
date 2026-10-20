import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { apiHandler, notFound } from "@/lib/http";
import { parsePeriodParams } from "@/lib/seo/period";
import { resolveTrafficPeriod } from "@/lib/seo/traffic";
import { loadUmamiSection } from "@/lib/seo/traffic-umami";

export const dynamic = "force-dynamic";

/**
 * Section Umami du trafic : `?periode=28d&comparer=1`. Toujours 200 pour un site connu : « non relié », « non configuré »
 * et « indisponible » sont des états affichés par l'écran, pas des erreurs.
 */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/trafic/umami">) => {
  const { siteId } = await ctx.params;

  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { umamiWebsiteId: true } });
  if (!site) throw notFound("Site");
  const state = parsePeriodParams(req.nextUrl.searchParams);
  const period = await resolveTrafficPeriod(siteId, state);
  const section = await loadUmamiSection({ umamiWebsiteId: site.umamiWebsiteId, period });
  return Response.json(section);
});
