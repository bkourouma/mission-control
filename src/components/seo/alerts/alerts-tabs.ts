/** Onglets de l'écran Alertes (logique pure, utilisable côté serveur par la page comme côté client par l'écran). */
export const ALERTS_TABS = ["alertes", "reglages", "regles"] as const;
export type AlertsTab = (typeof ALERTS_TABS)[number];

/** Onglet demandé par l'adresse (`?onglet=`), « alertes » par défaut. */
export function alertsTabFromParam(value: string | string[] | undefined): AlertsTab {
  const v = Array.isArray(value) ? value[0] : value;
  return (ALERTS_TABS as readonly string[]).includes(v ?? "") ? (v as AlertsTab) : "alertes";
}
