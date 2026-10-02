import type { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_RANGE, RANGES } from "@/lib/analytics";
import { siteSearch, sharedGscClient } from "@/lib/gsc";
import { apiHandler, notFound } from "@/lib/http";
import { searchRangeOf, type SearchNotConfiguredDto } from "@/lib/search";
import { findSite, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

const querySchema = z.object({ range: z.enum(RANGES).default(DEFAULT_RANGE) });

/**
 * Mots-clés et positions Google d'un site (Search Console) : requêtes et pages avec clics, impressions, CTR, position moyenne
 * et évolution. La propriété Search Console est retrouvée d'après le DOMAINE du site dans Umami.
 */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/search">) => {
  const gsc = sharedGscClient();
  const umami = sharedClient();
  if (!gsc || !umami) return Response.json({ configured: false } satisfies SearchNotConfiguredDto);
  const { id } = await ctx.params;
  const { range } = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  const site = await findSite(umami, id);
  if (!site) throw notFound("Site");
  return Response.json(await siteSearch(gsc, site.domain, searchRangeOf(range), Date.now()));
});
