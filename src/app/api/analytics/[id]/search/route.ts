import type { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_RANGE, RANGES } from "@/lib/analytics";
import { siteSearch, sharedGscClient } from "@/lib/gsc";
import { apiHandler } from "@/lib/http";
import { searchRangeOf, type SearchNotConfiguredDto } from "@/lib/search";
import { resolveLegacySite } from "@/lib/seo-keywords";

export const dynamic = "force-dynamic";

const querySchema = z.object({ range: z.enum(RANGES).default(DEFAULT_RANGE) });

/**
 * Mots-clés et positions Google d'un site (Search Console) : requêtes et pages avec clics, impressions, CTR, position moyenne
 * et évolution. La propriété Search Console est retrouvée d'après le DOMAINE du site (module SEO, Umami en repli).
 */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/search">) => {
  const gsc = sharedGscClient();
  if (!gsc) return Response.json({ configured: false } satisfies SearchNotConfiguredDto);
  const { id } = await ctx.params;
  const { range } = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  // Le domaine vient d'abord du Site du module SEO (Umami en repli seulement).
  const site = await resolveLegacySite(id);
  return Response.json(await siteSearch(gsc, site.domain, searchRangeOf(range), Date.now()));
});
