import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiHandler, HttpError, notFound, readJson } from "@/lib/http";
import { addKeyword, checkKeyword, getKeywords } from "@/lib/seo-keywords";
import { QUERY_MAX } from "@/lib/serp";
import { sharedSerper } from "@/lib/serper";
import { findSite, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

async function siteOf(id: string) {
  const umami = sharedClient();
  if (!umami) throw new HttpError(400, "Umami n'est pas relié : impossible de retrouver ce site.");
  const site = await findSite(umami, id);
  if (!site) throw notFound("Site");
  return site;
}

/** Mots-clés objectifs du site, propositions de Claude, concurrents et part de visibilité. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/keywords">) => {
  const { id } = await ctx.params;
  const site = await siteOf(id);
  return Response.json(await getKeywords(id, site.domain, !!sharedSerper()));
});

const bodySchema = z.object({ query: z.string().trim().min(2, "Mot-clé trop court.").max(QUERY_MAX, "Mot-clé trop long.") });

/** Ajoute un mot-clé objectif à la main ({"query":"…"}) et relève tout de suite sa 1re page Google si Serper est relié. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/keywords">) => {
  const { id } = await ctx.params;
  const { query } = bodySchema.parse(await readJson(req));
  const site = await siteOf(id);
  const kw = await addKeyword(id, site.domain, query);
  const serp = sharedSerper();
  // Le 1er relevé est immédiat ; s'il échoue, le worker le refera à son prochain passage.
  if (serp) await checkKeyword(serp, kw).catch((err) => console.error("[keywords]", (err as Error).message));
  return Response.json({ id: kw.id }, { status: 201 });
});
