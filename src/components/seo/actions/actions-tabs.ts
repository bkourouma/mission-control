/** Onglets de l'écran Actions (logique pure, utilisable côté serveur par la page comme côté client par l'écran). */
export const ACTIONS_TABS = ["idees", "taches", "effets"] as const;
export type ActionsTab = (typeof ACTIONS_TABS)[number];

/** Onglet demandé par l'adresse (`?onglet=taches`), « idees » par défaut. */
export function actionsTabFromParam(value: string | string[] | undefined): ActionsTab {
  const v = Array.isArray(value) ? value[0] : value;
  return (ACTIONS_TABS as readonly string[]).includes(v ?? "") ? (v as ActionsTab) : "idees";
}
