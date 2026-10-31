/**
 * Choix du mode d'authentification de l'IA (clé API ou abonnement) et contrôle du budget mensuel. La décision de mode est pure ;
 * le calcul des dépenses et le contrôle de budget sont remplis par le suivi de budget de l'autopilote.
 */
import { NonImplemente } from "./erreurs";
import type { AuthDecision, AuthMode, AutopilotRule, ResolvedAuthMode } from "./types";

export function resolveAuthMode(input: { authMode: AuthMode; apiUntil: string; apiSpentUsd: number; apiBudgetUsd: number; now: Date }): AuthDecision {
  if (input.authMode === "API") return { mode: "API", reason: "FIXED_API" };
  if (input.authMode === "SUBSCRIPTION") return { mode: "SUBSCRIPTION", reason: "FIXED_SUBSCRIPTION" };
  if (input.now.getTime() >= Date.parse(`${input.apiUntil}T00:00:00Z`)) return { mode: "SUBSCRIPTION", reason: "DATE_REACHED" };
  if (input.apiSpentUsd >= input.apiBudgetUsd) return { mode: "SUBSCRIPTION", reason: "API_BUDGET_EXHAUSTED" };
  return { mode: "API", reason: "API_BEFORE_DATE" };
}

export async function monthlyAiSpendUsd(mode: ResolvedAuthMode | null, now: Date, siteId?: string): Promise<number> {
  void mode;
  void now;
  void siteId;
  throw new NonImplemente("monthlyAiSpendUsd");
}

export async function checkAiBudget(siteId: string, now?: Date): Promise<{ ok: boolean; rule: AutopilotRule | null; message: string }> {
  void siteId;
  void now;
  throw new NonImplemente("checkAiBudget");
}
