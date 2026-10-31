/**
 * Suivi du déploiement des pull requests fusionnées (workflows GitHub) : état en attente, en cours, réussi, échoué ou dépassé.
 * Rempli par le suivi de déploiement de l'autopilote.
 */
import { NonImplemente } from "./erreurs";
import { neutralOutcome } from "./neutre";
import type { WorkflowRunLive } from "./ports";
import type { DeployState, StepContext, StepOutcome } from "./types";

export function evaluateDeployment(
  runs: WorkflowRunLive[],
  ctx: { mergedAt: Date; now: Date; timeoutMinutes: number },
): { state: DeployState; url: string | null } {
  void runs;
  void ctx;
  throw new NonImplemente("evaluateDeployment");
}

export async function runDeployWatch(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}
