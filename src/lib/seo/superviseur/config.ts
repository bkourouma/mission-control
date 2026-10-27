/**
 * Activation du passage horaire du superviseur. `MC_SEO_SUPERVISOR_ENABLED` : absent ou vide, activé (sauf pendant les tests :
 * Vitest ou NODE_ENV=test) ; sinon seules les valeurs vraies reconnues activent (1, true, oui, on, yes, enabled, activé, actif…).
 * Toute autre valeur non vide (false, faux, disabled, désactivé, une faute de frappe…) DÉSACTIVE : en cas de doute, rien ne tourne.
 */
const VRAIES = ["1", "true", "vrai", "oui", "yes", "on", "enabled", "enable", "active", "activé", "actif"];

export function isSupervisorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MC_SEO_SUPERVISOR_ENABLED ?? "").trim().toLowerCase();
  if (raw === "") return !(env.NODE_ENV === "test" || env.VITEST !== undefined);
  return VRAIES.includes(raw);
}
