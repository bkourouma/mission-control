/**
 * Crée une tâche depuis une alerte SEO du site.
 *  - POST : corps strict `{ alertId }` (texte) → 201 `{ task, created: true }`, ou 200 `{ task, created: false }`
 *    si une tâche non faite existe déjà pour cette alerte. Alerte d'un autre site ou inconnue : 404.
 */
import { z } from "zod";
import { createTaskFromAlert } from "@/lib/seo/actions/tasks";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite, parseBody } from "../../_route";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  alertId: z.string({ error: "L'alerte est obligatoire." }).trim().min(1, "L'alerte est obligatoire.").max(100, "L'identifiant de l'alerte est trop long."),
});

export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/taches/depuis-alerte">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  const { alertId } = await parseBody(req, bodySchema);
  const { task, created } = await createTaskFromAlert(site.id, alertId);
  return jsonNoStore({ task, created }, created ? 201 : 200);
});
