/**
 * Envoi en un clic de mots-clés vers le suivi des positions ou vers la rédaction.
 *  - POST : corps `{ to: "tracking" | "writing", items: [{ keyword, locationCode, languageCode, locationLabel? }] }` (1 à 500)
 *    → `{ to, message, report? | documents? }` (voir `sendKeywords`). Aucun appel payant ; un site archivé est refusé (409).
 */
import { z } from "zod";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { sendKeywords } from "@/lib/seo/keywords-research/handoff";
import { jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { HANDOFF_TARGETS, MAX_ITEMS_PER_REQUEST, keywordHandoffSchema } from "@/lib/seo/keywords-research/types";

export const dynamic = "force-dynamic";

const handoffItemSchema = keywordHandoffSchema.omit({ to: true }).extend({
  locationLabel: z.string().trim().max(120, "Le nom du lieu est trop long.").nullable().optional(),
});

const sendSchema = z.object({
  to: z.enum(HANDOFF_TARGETS, { error: "La destination est invalide." }),
  items: z
    .array(handoffItemSchema, { error: "La liste des mots-clés à envoyer est invalide." })
    .min(1, "Indiquez au moins un mot-clé à envoyer.")
    .max(MAX_ITEMS_PER_REQUEST, `Au plus ${MAX_ITEMS_PER_REQUEST} mots-clés peuvent être envoyés à la fois.`),
});

export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/envoi">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId, { write: true });
  const { to, items } = sendSchema.parse(await readBoundedJson(req));
  return jsonNoStore(await sendKeywords(site.id, to, items.map((item) => ({ ...item, to }))));
});
