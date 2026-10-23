/**
 * Crée une tâche technique depuis un problème d'audit du site.
 *  - POST : corps strict `{ issueId }` (entier positif) → 201 `{ task, created: true }`, ou 200 `{ task, created: false }`
 *    si une tâche non faite existe déjà pour ce problème. Problème d'un autre site ou inconnu : 404.
 */
import { z } from "zod";
import { createTaskFromAuditIssue } from "@/lib/seo/actions/tasks";
import { jsonNoStore, keywordRoute } from "@/lib/seo/keywords-research/route-helpers";
import { loadActionsSite, parseBody } from "../../_route";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  issueId: z.number({ error: "Le problème d'audit est obligatoire." }).int("Le problème d'audit est invalide.").positive("Le problème d'audit est invalide."),
});

export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/actions/taches/depuis-audit">) => {
  const { siteId } = await ctx.params;
  const site = await loadActionsSite(siteId, { write: true });
  const { issueId } = await parseBody(req, bodySchema);
  const { task, created } = await createTaskFromAuditIssue(site.id, issueId);
  return jsonNoStore({ task, created }, created ? 201 : 200);
});
