/**
 * Corps des routes de réécriture. Volontairement lâches : l'ordre des contrôles impose de valider les indices (400) APRÈS
 * le relevé introuvable (404) et le relevé périmé (409). Le service fait la validation fine (`parseRewriteSelection`).
 */
import { z } from "zod";

export const rewriteBodySchema = z.object({
  runId: z.string({ error: "L'identifiant du relevé est manquant." }).min(1, "L'identifiant du relevé est manquant.").max(200),
  passageIndexes: z.array(z.unknown(), { error: "La liste des passages est manquante." }),
  maxCostUsd: z.unknown().optional(),
});
export type RewriteBody = z.infer<typeof rewriteBodySchema>;
