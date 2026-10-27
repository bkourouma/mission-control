/**
 * Activation du passage horaire du superviseur. `MC_SEO_SUPERVISOR_ENABLED` : « false », « 0 », « off », « non » ou « no » désactive ;
 * « true », « 1 », « on », « oui » ou « yes » active ; absent ou vide : activé, sauf pendant les tests (Vitest, NODE_ENV=test).
 */
export function isSupervisorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MC_SEO_SUPERVISOR_ENABLED ?? "").trim().toLowerCase();
  if (["false", "0", "off", "non", "no"].includes(raw)) return false;
  if (["true", "1", "on", "oui", "yes"].includes(raw)) return true;
  return !(env.NODE_ENV === "test" || env.VITEST !== undefined);
}
