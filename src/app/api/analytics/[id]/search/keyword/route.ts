import type { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_RANGE, RANGES } from "@/lib/analytics";
import { keywordHistory, sharedGscClient } from "@/lib/gsc";
import { apiHandler, notFound } from "@/lib/http";
import { searchRangeOf, type SearchNotConfiguredDto } from "@/lib/search";
import { findSite, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  q: z.string().trim().min(1, "Mot-clé manquant.").max(300, "Mot-clé trop long."),
  range: z.enum(RANGES).default(DEFAULT_RANGE),
});

/** Évolution jour par jour de la position d'un mot-clé précis. */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/search/keyword">) => {
  const gsc = sharedGscClient();
  const umami = sharedClient();
  if (!gsc || !umami) return Response.json({ configured: false } satisfies SearchNotConfiguredDto);
  const { id } = await ctx.params;
  const { q, range } = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  const site = await findSite(umami, id);
  if (!site) throw notFound("Site");
  return Response.json(await keywordHistory(gsc, site.domain, q, searchRangeOf(range), Date.now()));
});
