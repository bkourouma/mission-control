/**
 * Questions « Autres questions posées » vues dans Google, relevées avec le suivi des positions du site.
 *  - GET : `?mot=<mot-clé d'origine>` (facultatif) et `?limite=<1 à 500>` (200 par défaut)
 *    → `{ questions: [{ id, keyword, keywordId, question, locationCode, languageCode, firstSeenAt, lastSeenAt, seenCount }], truncated }`,
 *    triées par dernier relevé puis par fréquence. Lecture seule, aucun appel DataForSEO (gratuit) ; 404 si le site est inconnu.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { listPaaQuestions } from "@/lib/seo/rank-paa";
import { PAA_MAX_LIMIT } from "@/lib/seo/rank-paa-types";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  mot: z.string().trim().max(200, "Le mot-clé est trop long.").optional(),
  limite: z.coerce.number({ error: "La limite est invalide." }).int("La limite est invalide.").min(1, "La limite est invalide.").max(PAA_MAX_LIMIT, `La limite ne peut pas dépasser ${PAA_MAX_LIMIT}.`).optional(),
});

export const GET = keywordRoute(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/questions">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const params = req.nextUrl.searchParams;
  const query = querySchema.parse({ mot: params.get("mot") ?? undefined, limite: params.get("limite") ?? undefined });
  return jsonNoStore(await listPaaQuestions(prisma, site.id, { keyword: query.mot ?? null, limit: query.limite ?? null }));
});
