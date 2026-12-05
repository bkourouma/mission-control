import { apiHandler } from "@/lib/http";
import { assertSite, jsonNoStore } from "@/lib/seo/audit/score-route";
import { parseBotPeriod, readBots } from "@/lib/seo/bots/read";

export const dynamic = "force-dynamic";

/**
 * Passages des robots pour l'écran « Robots » : `BotsDto`. Paramètre `jours` : 7, 28 (défaut) ou 90.
 * Refus : 404 site inconnu, 400 période invalide. Lecture seule.
 */
export const GET = apiHandler(async (req: Request, ctx: { params: Promise<{ siteId: string }> }) => {
  const { siteId } = await ctx.params;
  await assertSite(siteId);
  const days = parseBotPeriod(new URL(req.url).searchParams.get("jours"));
  return jsonNoStore(await readBots(siteId, days));
});
