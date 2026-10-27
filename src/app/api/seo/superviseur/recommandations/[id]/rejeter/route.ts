import { z } from "zod";
import type { RecommendationChangeDto } from "@/components/seo/superviseur/types";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { dismissRecommendation } from "@/lib/seo/superviseur/store";
import { recommandationHandler } from "../../erreurs";
import { toRecommendationDtoAvecSite } from "../../serialisation";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;
const MOTIF_MAX_CHARS = 500;

const corpsSchema = z.object({
  motif: z.string().max(MOTIF_MAX_CHARS, `Le motif ne peut pas dépasser ${MOTIF_MAX_CHARS} caractères.`).optional(),
});

/**
 * Rejette une recommandation (→ DISMISSED). Corps JSON facultatif `{ motif?: string }`.
 * Le store n'a pas de champ pour le motif : il est validé puis volontairement ignoré (à stocker dans une évolution ultérieure).
 */
export const POST = recommandationHandler(async (req: Request, ctx: RouteContext<"/api/seo/superviseur/recommandations/[id]/rejeter">) => {
  const { id } = await ctx.params;
  corpsSchema.parse(await readBoundedJson(req, { allowEmpty: true, maxBytes: BODY_MAX_BYTES }));
  const recommendation = await dismissRecommendation(id);
  const body: RecommendationChangeDto = { recommendation: await toRecommendationDtoAvecSite(recommendation) };
  return Response.json(body, { headers: NO_STORE });
});
