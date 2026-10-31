/**
 * Cycle de l'autopilote : exécute les étapes dans l'ordre, une par une, sans jamais lever. Une étape en échec n'arrête pas les suivantes ;
 * interrupteur général coupé (ou politique illisible), seules les étapes qui surveillent l'existant continuent.
 */
import { maskSecrets } from "../superviseur/masque";
import { runAutoApproval } from "./approbation";
import { runPostDeployChecks } from "./controle-en-ligne";
import { runDeployWatch } from "./deploiement";
import { runEventTriggers } from "./declencheurs";
import { runWeeklyStatusReports } from "./etat-des-lieux";
import { runAutoMerge } from "./fusion";
import { loadGlobalPolicy } from "./politique";
import { runRollbacks } from "./retour-arriere";
import { CYCLE_STEPS, STEPS_ACTIVE_WHEN_DISABLED, type CycleResult, type CycleStep, type StepContext, type StepOutcome, type StepResult } from "./types";
import { collectVerifications, startVerifications } from "./verificateur";

export type StepFn = (ctx: StepContext) => Promise<StepOutcome>;

export const DEFAULT_STEPS: Record<CycleStep, StepFn> = {
  events: runEventTriggers,
  approval: runAutoApproval,
  "verification-start": startVerifications,
  "verification-collect": collectVerifications,
  merge: runAutoMerge,
  deploy: runDeployWatch,
  "post-deploy": runPostDeployChecks,
  rollback: runRollbacks,
  reports: runWeeklyStatusReports,
};

const messageOf = (err: unknown): string => maskSecrets(err instanceof Error ? err.message : String(err));

export async function runAutopilotCycle(
  opts: { now?: Date; steps?: Partial<Record<CycleStep, StepFn>>; loadPolicy?: () => Promise<{ enabled: boolean }> } = {},
): Promise<CycleResult> {
  const startedAt = new Date();
  const now = opts.now ?? startedAt;
  const load = opts.loadPolicy ?? loadGlobalPolicy;

  let enabled = false;
  let policyError: string | null = null;
  try {
    enabled = (await load()).enabled === true;
  } catch (err) {
    policyError = `lecture de la politique impossible : ${messageOf(err)}`;
  }

  const ctx: StepContext = { now };
  const steps: StepResult[] = [];
  let policyErrorReported = false; // une seule ligne de journal, pas une par étape sautée
  for (const step of CYCLE_STEPS) {
    if (!enabled && !STEPS_ACTIVE_WHEN_DISABLED.includes(step)) {
      const errors: string[] = policyError && !policyErrorReported ? [policyError] : [];
      policyErrorReported = policyErrorReported || errors.length > 0;
      steps.push({ step, processed: 0, notes: [], errors, skipped: "KILL_SWITCH" });
      continue;
    }
    try {
      const outcome = await (opts.steps?.[step] ?? DEFAULT_STEPS[step])(ctx);
      steps.push({ ...outcome, step });
    } catch (err) {
      steps.push({ step, processed: 0, notes: [], errors: [messageOf(err)] });
    }
  }
  return { startedAt, finishedAt: new Date(), steps };
}
