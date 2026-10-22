import type { NextRequest } from "next/server";
import { z } from "zod";
import { getAiSpend, getAiState, setAiMonthlyCap } from "@/lib/seo/ai/client";
import { json, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

const capSchema = z.object({
  capUsd: z.number({ error: "Le plafond doit être un nombre en dollars." }).finite("Le plafond doit être un nombre en dollars."),
});

async function currentState() {
  return { state: getAiState(), spend: await getAiSpend() };
}

/** État de l'assistant IA (clé présente ou non, modèle) et dépense du mois. Réglages communs à tous les sites. */
export const GET = writingHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/ia">) => {
  await loadSite((await ctx.params).siteId);
  return json(await currentState());
});

/** Règle le plafond mensuel de dépense IA (corps `{ capUsd }`, au-dessus de 0 $ et jusqu'à 1 000 $). */
export const PATCH = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/ia">) => {
  await loadSite((await ctx.params).siteId);
  const { capUsd } = await readBody(req, capSchema);
  await setAiMonthlyCap(capUsd);
  return json(await currentState());
});
