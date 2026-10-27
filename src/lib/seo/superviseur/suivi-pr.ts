import type { PullRequestFollowResult } from "./types";

/**
 * Suivi des pull requests (point d'entrée VIDE du lot 0, rempli par le lot « suivi des PR »).
 *
 * Contrat : pour chaque recommandation de type CODE rattachée à un run ou à une PR, mettre à jour `prUrl`, `prNumber`, `prState`,
 * `ciState` à partir de l'état que le relais pousse vers `ProjectRepo` et du lien de PR du run, faire avancer `status` par
 * `transition()` (jamais de saut interdit) et consigner `lastError`. Aucune IA, aucun coût, aucune écriture sur un dépôt.
 *
 * Appelé par `prFollowTick` (worker, toutes les 10 minutes).
 */
export async function followPullRequests(): Promise<PullRequestFollowResult> {
  return { checked: 0, updated: 0, errors: [] };
}
