/** Onglets de la page d'un rapport (logique pure, utilisable côté serveur par la page comme côté client par l'écran). */
export const REPORT_TABS = ["contenu", "apercu", "envoi", "historique"] as const;
export type ReportTab = (typeof REPORT_TABS)[number];

/** Onglet demandé par l'adresse (`?onglet=`), « contenu » par défaut. */
export function reportTabFromParam(value: string | string[] | undefined): ReportTab {
  const v = Array.isArray(value) ? value[0] : value;
  return (REPORT_TABS as readonly string[]).includes(v ?? "") ? (v as ReportTab) : "contenu";
}
