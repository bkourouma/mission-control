import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiHandler, readJson } from "@/lib/http";
import { addKeyword, getKeywords, resolveLegacySite } from "@/lib/seo-keywords";
import { QUERY_MAX } from "@/lib/serp";

export const dynamic = "force-dynamic";

/** Mots-clés suivis du site, propositions de Claude, concurrents et part de visibilité (positions du dernier relevé DataForSEO). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/keywords">) => {
  const { id } = await ctx.params;
  const site = await resolveLegacySite(id);
  return Response.json(await getKeywords(id, site.domain, true)); // `configured` est recalculé : il dit si DataForSEO est configuré
});

const bodySchema = z.object({ query: z.string().trim().min(2, "Mot-clé trop court.").max(QUERY_MAX, "Mot-clé trop long.") });

/**
 * Ajoute un mot-clé suivi à la main ({"query":"…"}). Aucun relevé immédiat : sa position est relevée au prochain passage
 * hebdomadaire du worker. Refusé (400) pour un site archivé, (409) au-delà du plafond de mots-clés suivis
 * par site (`MAX_SITE_KEYWORDS`, 500 par défaut, réglable par SEO_MAX_KEYWORDS_PER_SITE).
 */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/keywords">) => {
  const { id } = await ctx.params;
  const { query } = bodySchema.parse(await readJson(req));
  const site = await resolveLegacySite(id, { write: true });
  const kw = await addKeyword(id, site.domain, query);
  return Response.json({ id: kw.id }, { status: 201 });
});
