import { isSupervisorEnabled } from "../config";

/**
 * Activation de l'automatisation du centre de pilotage (`centreAutoTick`). `MC_SEO_CENTRE_AUTO_ENABLED` : absent ou vide, activé
 * (sauf pendant les tests : Vitest ou NODE_ENV=test) ; sinon seules les valeurs vraies reconnues activent. Toute autre valeur non vide
 * (false, faux, désactivé, une faute de frappe…) DÉSACTIVE : en cas de doute, rien ne part tout seul (même convention que
 * `MC_SEO_SUPERVISOR_ENABLED`).
 */
const VRAIES = ["1", "true", "vrai", "oui", "yes", "on", "enabled", "enable", "active", "activé", "actif"];

export function isCentreAutoEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MC_SEO_CENTRE_AUTO_ENABLED ?? "").trim().toLowerCase();
  if (raw === "") return !(env.NODE_ENV === "test" || env.VITEST !== undefined);
  return VRAIES.includes(raw);
}

/** Vrai si l'automatisation peut tourner : sa propre variable ET le superviseur actifs (le superviseur coupé coupe tout). */
export function isCentreAutoActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return isCentreAutoEnabled(env) && isSupervisorEnabled(env);
}
