/**
 * Second agent qui relit chaque pull request avant fusion : consigne, lecture du rapport, lancement et recueil des verdicts.
 * Rempli par le vérificateur de l'autopilote.
 */
import type { Recommendation } from "../superviseur/types";
import { NonImplemente } from "./erreurs";
import { neutralOutcome } from "./neutre";
import type { StepContext, StepOutcome, VerifierReport } from "./types";

export function buildVerifierPrompt(input: { rec: Recommendation; prUrl: string; headSha: string; rulesPaths: string[]; protectedPaths: string[] }): string {
  void input;
  throw new NonImplemente("buildVerifierPrompt");
}

export function parseVerifierReport(raw: string | null): VerifierReport | null {
  void raw;
  throw new NonImplemente("parseVerifierReport");
}

export async function startVerifications(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}

export async function collectVerifications(ctx: StepContext): Promise<StepOutcome> {
  void ctx;
  return neutralOutcome();
}
