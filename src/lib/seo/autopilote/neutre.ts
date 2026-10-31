/**
 * Résultat « neutre » d'une étape du cycle : rien traité, rien à dire. Sert aux étapes dont le corps n'est pas encore écrit,
 * pour que l'application se comporte comme avant leur arrivée.
 */
import type { StepOutcome } from "./types";

export function neutralOutcome(): StepOutcome {
  return { processed: 0, notes: [], errors: [] };
}
