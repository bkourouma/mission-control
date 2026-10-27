import type { RunSupervisorPassOptions, SupervisorPassResult } from "./types";

/**
 * Passage du superviseur (point d'entrée VIDE du lot 0, rempli par le lot « passage »).
 *
 * Contrat : pour chaque site non archivé (ou ceux de `opts.siteIds`), LIRE les sources déjà en base (audit, alertes, idées, rapport de
 * l'Agent SEO, Search Console, positions) sans appeler de service payant ni d'IA, déposer chaque constat par `upsertRecommendation`
 * (empreinte), consigner un `SeoSupervisorPass`. L'échec d'un site va dans `errors` sans arrêter les autres. Ne lance jamais d'exécution.
 *
 * Appelé par `supervisorTick` (worker, toutes les heures) et, plus tard, par la route de passage à la demande.
 */
export async function runSupervisorPass(opts: RunSupervisorPassOptions = {}): Promise<SupervisorPassResult> {
  return {
    passId: null,
    trigger: opts.trigger ?? "AUTO",
    sitesChecked: 0,
    newRecommendations: 0,
    updatedRecommendations: 0,
    errors: [],
  };
}
