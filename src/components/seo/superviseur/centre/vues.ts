/** Logique pure des onglets du centre de pilotage du superviseur (`?vue=`). */
export const CENTRE_VUES = ["pilotage", "recommandations", "automatisations", "journal", "discussion"] as const;
export type CentreVue = (typeof CENTRE_VUES)[number];

export const CENTRE_PATH = "/seo/superviseur";

export const VUE_LABELS: Record<CentreVue, string> = {
  pilotage: "Pilotage",
  recommandations: "Recommandations",
  automatisations: "Automatisations",
  journal: "Journal",
  discussion: "Discussion",
};

/** Vue demandée par l'adresse ; valeur absente ou inconnue : « pilotage ». */
export function vueFromSearch(params: URLSearchParams): CentreVue {
  const v = params.get("vue");
  return (CENTRE_VUES as readonly string[]).includes(v ?? "") ? (v as CentreVue) : "pilotage";
}

/** Adresse d'un onglet : conserve les autres paramètres (filtres de l'inbox) ; pas de `vue` pour « pilotage » ; `c` (conversation) n'appartient qu'à « discussion ». */
export function vueHref(vue: CentreVue, currentParams: URLSearchParams): string {
  const next = new URLSearchParams(currentParams);
  next.delete("vue");
  if (vue !== "discussion") next.delete("c");
  if (vue !== "pilotage") next.set("vue", vue);
  const qs = next.toString();
  return qs ? `${CENTRE_PATH}?${qs}` : CENTRE_PATH;
}
