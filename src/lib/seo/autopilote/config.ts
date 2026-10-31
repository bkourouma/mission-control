/**
 * Activation de l'autopilote SEO, par variables d'environnement.
 *
 * - `MC_SEO_AUTONOMY_ENABLED` : cycle de l'autopilote. MISE EN SERVICE VOLONTAIRE (opt-in) : absent ou vide = DÉSACTIVÉ ; seules les
 *   valeurs vraies reconnues l'activent (elle est posée à l'installation). Toute autre valeur (false, faux, une faute de frappe…) désactive.
 *   Elle PRIME sur la politique en base : désactivée, plus rien ne tourne, même la surveillance des fusions déjà faites.
 * - `MC_SEO_AUTONOMY_MERGE_ENABLED` : fusions automatiques, une fois le cycle activé. Absent ou vide : actif, sauf pendant les tests ;
 *   sinon seules les valeurs vraies reconnues activent.
 * - `GITHUB_MERGE_TOKEN` : jeton de fusion, distinct de tout autre jeton GitHub (jamais `GITHUB_TOKEN` ni `GH_TOKEN`).
 */

// Même liste que `isSupervisorEnabled` (../superviseur/config.ts), qui ne l'exporte pas : à garder identique.
/** Valeurs vraies reconnues pour les interrupteurs d'environnement (réutilisées par les autres modules de l'autopilote). */
export const VRAIES = ["1", "true", "vrai", "oui", "yes", "on", "enabled", "enable", "active", "activé", "actif"];

function isEnabled(raw: string | undefined, env: NodeJS.ProcessEnv, optIn: boolean): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "") return optIn ? false : !(env.NODE_ENV === "test" || env.VITEST !== undefined);
  return VRAIES.includes(value);
}

export function isAutopilotCycleEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isEnabled(env.MC_SEO_AUTONOMY_ENABLED, env, true);
}

export function isAutoMergeEnabledByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return isEnabled(env.MC_SEO_AUTONOMY_MERGE_ENABLED, env, false);
}

/** Jeton réservé aux fusions ; `null` s'il est absent ou vide. */
export function mergeToken(env: NodeJS.ProcessEnv = process.env): string | null {
  const token = (env.GITHUB_MERGE_TOKEN ?? "").trim();
  return token === "" ? null : token;
}
