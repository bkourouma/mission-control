/**
 * Approbation automatique des recommandations qui correspondent à la politique (décision pure, puis application).
 * Rempli par l'approbation automatique de l'autopilote.
 */
import { NonImplemente } from "./erreurs";
import { neutralOutcome } from "./neutre";
import type { ApprovalDecision, ApprovalInput, StepContext, StepOutcome } from "./types";

export function evaluateAutoApproval(input: ApprovalInput): ApprovalDecision {
  void input;
  throw new NonImplemente("evaluateAutoApproval");
}

export async function runAutoApproval(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}
