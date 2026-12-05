import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { getRemainingBudgetUsd, getScheduleResponse, updateSchedule } from "@/lib/seo/ai-visibility/schedule";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { json, SMALL_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ siteId: string }> };

/**
 * Planification des relevés : `ScheduleResponse` (réglage, dernier et prochain passage, dernière erreur, reste du plafond mensuel
 * d'IA). N'écrit rien, n'appelle aucun modèle. Refus : 404 site inconnu.
 */
export const GET = visibilityHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return json(await getScheduleResponse(siteId));
});

/**
 * Enregistre `{ frequency: "none" | "weekly" | "monthly", day, maxCostUsd }` et recalcule le prochain passage.
 * Refus : 400 réglage invalide (dont fréquence active sans coût maximal), 404 site inconnu, 409 `site_archived`.
 */
export const PUT = visibilityHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req, { maxBytes: SMALL_BODY_MAX_BYTES });
  const schedule = await updateSchedule(siteId, body);
  return json({ schedule, remainingUsd: await getRemainingBudgetUsd() });
});
