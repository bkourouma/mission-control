/**
 * Gardes d'état partagées (pures, implémentées) : ce qui rend un verdict du vérificateur utilisable pour une fusion, et le protocole en
 * trois temps d'une fusion (intention posée AVANT l'appel à GitHub, puis confirmation ou annulation). Chaque règle vit ici pour que la
 * vérification, la fusion et le suivi des PR ne la réinterprètent pas.
 */
import type { AutopilotRecommendationState } from "./types";

/** Champs écrits en base : même forme que `RecStatePatch` (voir etat-reco.ts), sans en dépendre. */
type StatePatch = Partial<Omit<AutopilotRecommendationState, "recommendationId" | "createdAt" | "updatedAt">>;

/**
 * Patch à écrire au LANCEMENT d'une vérification, d'un seul coup : le commit visé est remplacé ET l'ancien verdict est effacé. Un verdict
 * rendu pour un commit antérieur ne peut ainsi jamais être réutilisé après un nouveau commit.
 */
export function verificationLaunchPatch(headSha: string, runId: string | null, attempts: number): StatePatch {
  return {
    verifyState: "RUNNING",
    verifyVerdict: null,
    verifyReasons: null,
    verifiedAt: null,
    verifiedHeadSha: headSha,
    verifyRunId: runId,
    verifyAttempts: attempts,
  };
}

/** Un verdict est utilisable pour fusionner : vérification terminée, verdict OK, rendu pour exactement le commit de tête actuel. */
export function isVerdictUsable(
  state: Pick<AutopilotRecommendationState, "verifyState" | "verifyVerdict" | "verifiedHeadSha"> | null,
  liveHeadSha: string,
): boolean {
  return !!state && state.verifyState === "DONE" && state.verifyVerdict === "OK" && !!state.verifiedHeadSha && state.verifiedHeadSha === liveHeadSha && liveHeadSha !== "";
}

/**
 * Intention de fusion, posée AVANT l'appel à GitHub (le commit visé est `verifiedHeadSha`, déjà en base) : si le processus s'arrête entre la
 * fusion et son enregistrement, la fusion reste reconnue comme celle de l'autopilote.
 */
export function mergeIntentPatch(now: Date): StatePatch {
  return { mergedBy: "AUTOPILOT", mergedAt: now, mergeCommitSha: null };
}

/** Confirmation de la fusion : le commit de fusion est connu. */
export function mergeConfirmPatch(commitSha: string): StatePatch {
  return { mergedBy: "AUTOPILOT", mergeCommitSha: commitSha };
}

/** Annulation de l'intention (GitHub a refusé, rien n'a été fusionné). */
export function mergeCancelPatch(): StatePatch {
  return { mergedBy: null, mergedAt: null, mergeCommitSha: null };
}

/**
 * Vrai si une fusion de l'autopilote a été entreprise pour cette recommandation (intention posée, qu'elle soit confirmée ou non). Le suivi des
 * PR qui voit `MERGED` alors que ceci est vrai doit traiter la fusion comme celle de l'autopilote, jamais comme celle de l'utilisateur.
 */
export function hasAutopilotMergeIntent(state: Pick<AutopilotRecommendationState, "mergedBy" | "mergedAt"> | null): boolean {
  return !!state && state.mergedBy === "AUTOPILOT" && state.mergedAt !== null;
}
