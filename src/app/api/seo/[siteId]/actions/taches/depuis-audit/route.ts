/**
 * Crée une tâche technique depuis un problème d'audit du site.
 *  - POST : corps strict `{ issueId }` (entier positif) → 201 `{ task, created: true }`, ou 200 `{ task, created: false }`
 *    si une tâche non faite existe déjà pour ce CONTRÔLE (n'importe quelle occurrence du même contrôle, dans n'importe quel
 *    audit du site : on ne crée pas une tâche par page). Problème d'un autre site ou inconnu : 404.
 *  - La réponse porte aussi `ideaId` : l'idée équivalente du plan d'actions (même contrôle), passée à « Transformée en tâche »
 *    si elle était « Nouvelle » ; null s'il n'y en a pas. Le lien « Voir la tâche » se construit avec `task.id`.
 *  - `sourceId` de la tâche = `check:<checkId>` (contrôle stable), pas l'occurrence : les occurrences sont recréées à chaque calcul.
 *  - Le titre de la tâche cite le nombre de pages concernées (« Titres trop longs (31 pages) »), la description donne le
 *    nombre de pages et une page en exemple.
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
  const { task, created, ideaId } = await createTaskFromAuditIssue(site.id, issueId);
  return jsonNoStore({ task, created, ideaId }, created ? 201 : 200);
});
