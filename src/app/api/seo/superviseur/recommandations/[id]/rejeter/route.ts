import { z } from "zod";
import type { RecommendationChangeDto } from "@/components/seo/superviseur/types";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { dismissRecommendation } from "@/lib/seo/superviseur/store";
import { DISMISS_REASON_MAX_CHARS } from "@/lib/seo/superviseur/types";
import { recommandationHandler } from "../../erreurs";
import { nettoyerMotif } from "../../filtres";
import { toRecommendationDtoAvecSite } from "../../serialisation";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

const corpsSchema = z.object({
  motif: z.string().max(DISMISS_REASON_MAX_CHARS, `Le motif ne peut pas dépasser ${DISMISS_REASON_MAX_CHARS} caractères.`).nullish(),
});

/**
 * Rejette une recommandation (→ DISMISSED). Corps JSON facultatif `{ motif?: string }` (500 caractères au plus, sinon 400).
 * Le motif est du texte libre, jamais interprété : nettoyé (`nettoyerMotif`) puis conservé dans `dismissReason`
 * (le store masque les secrets à l'écriture, le DTO les masque à la lecture).
 */
export const POST = recommandationHandler(async (req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]/rejeter">) => {
  const { id } = await ctx.params;
  const corps = corpsSchema.parse(await readBoundedJson(req, { allowEmpty: true, maxBytes: BODY_MAX_BYTES }));
  const recommendation = await dismissRecommendation(id, { reason: nettoyerMotif(corps.motif), now: new Date() });
  const body: RecommendationChangeDto = { recommendation: await toRecommendationDtoAvecSite(recommendation) };
  return Response.json(body, { headers: NO_STORE });
});
