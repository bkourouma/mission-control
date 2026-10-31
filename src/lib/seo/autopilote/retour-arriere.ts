/**
 * Retour arrière automatique d'une fusion dont le déploiement ou le contrôle en ligne a échoué (PR d'annulation, suivi, pause des fusions).
 * Rempli par le retour arrière de l'autopilote.
 */
import { neutralOutcome } from "./neutre";
import type { StepContext, StepOutcome } from "./types";

export async function runRollbacks(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}
