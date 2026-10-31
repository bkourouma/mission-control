import { isAutoMergeEnabledByEnv, isAutopilotCycleEnabled, mergeToken } from "@/lib/seo/autopilote/config";
import { isSupervisorEnabled } from "@/lib/seo/superviseur/config";
import type { AutopilotEnvDto, GeneralState, MergeState } from "@/components/seo/autopilote/reglages/types";

/** États de l'autopilote : calcul pur à partir de la politique globale et de l'environnement (indicateurs seulement). */

/** Indicateurs de l'environnement du serveur : jamais une valeur de variable, jamais le jeton. */
export function readEnvFlags(env: NodeJS.ProcessEnv = process.env): AutopilotEnvDto {
  return {
    cycleEnabled: isAutopilotCycleEnabled(env),
    supervisorEnabled: isSupervisorEnabled(env),
    mergeAllowedByEnv: isAutoMergeEnabledByEnv(env),
    mergeTokenConfigured: mergeToken(env) !== null,
  };
}

export function computeGeneralState(policy: { enabled: boolean }, env: AutopilotEnvDto): GeneralState {
  if (!env.cycleEnabled) return "OFF_ENV";
  if (!env.supervisorEnabled) return "OFF_SUPERVISOR";
  if (!policy.enabled) return "OFF_POLICY";
  return "ACTIVE";
}

export function computeMergeState(policy: { enabled: boolean; mergeEnabled: boolean }, env: AutopilotEnvDto): MergeState {
  if (computeGeneralState(policy, env) !== "ACTIVE") return "OFF_GENERAL";
  if (!policy.mergeEnabled) return "OFF_POLICY";
  if (!env.mergeAllowedByEnv) return "OFF_ENV";
  if (!env.mergeTokenConfigured) return "NO_TOKEN";
  return "ACTIVE";
}
