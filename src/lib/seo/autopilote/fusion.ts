/**
 * Fusion automatique des pull requests vérifiées : décision pure d'éligibilité, puis fusion. Rempli par la fusion automatique de l'autopilote.
 */
import { NonImplemente } from "./erreurs";
import { neutralOutcome } from "./neutre";
import type { MergeCheckInput, MergeDecision, StepContext, StepOutcome } from "./types";

export function evaluateMergeEligibility(input: MergeCheckInput): MergeDecision {
  void input;
  throw new NonImplemente("evaluateMergeEligibility");
}

export async function runAutoMerge(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}
