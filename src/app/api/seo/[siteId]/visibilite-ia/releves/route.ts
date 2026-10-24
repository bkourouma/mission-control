import { z } from "zod";
import { visibilityHandler } from "@/lib/seo/ai-visibility/route-kit";
import { resumeRun, startRun } from "@/lib/seo/ai-visibility/service";
import { json, readBody } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

const startSchema = z
  .object({
    maxCostUsd: z
      .number({ error: "Le coût maximal doit être un nombre en dollars." })
      .finite("Le coût maximal doit être un nombre en dollars.")
      .min(0, "Le coût maximal ne peut pas être négatif.")
      .optional(),
    resumeRunId: z.string({ error: "Identifiant de relevé invalide." }).min(1, "Identifiant de relevé invalide.").max(64, "Identifiant de relevé invalide.").optional(),
  })
  .strict();

/**
 * Lance un relevé (corps `{ maxCostUsd? }`, le devis vu par l'utilisateur) ou reprend un relevé interrompu (`{ resumeRunId }`).
 * Corps vide accepté. 202 `{ run }` : le relevé tourne en tâche de fond (suivre `releves/[runId]`).
 * Refus : 400 corps invalide, 402 `cap_reached`, 404 site ou relevé inconnu, 409 `site_archived`, `run_running`, `cost_changed`, `run_done`, 503 `not_configured`.
 * Ordre réel : corps (400) → site (404) → site actif (409) → relevé en cours (409) → IA configurée (503) → plafond (402) → coût changé (409).
 */
export const POST = visibilityHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/visibilite-ia/releves">) => {
  const { siteId } = await ctx.params;
  const body = await readBody(req, startSchema, { allowEmpty: true });
  const run = body.resumeRunId ? await resumeRun(siteId, body.resumeRunId) : await startRun(siteId, { maxCostUsd: body.maxCostUsd });
  return json({ run }, 202);
});
