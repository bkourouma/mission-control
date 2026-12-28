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

/** Phrase affichée sous le titre de la page, propre à chaque onglet. */
export const VUE_DESCRIPTIONS: Record<CentreVue, string> = {
  pilotage: "Voyez l'état de chaque action SEO sur chacun de vos sites, et lancez ce qui doit l'être.",
  recommandations: "Les améliorations proposées pour vos sites, à accepter ou à écarter.",
  automatisations: "Choisissez ce qui se lance tout seul, à quelle fréquence et avec quel plafond de dépense.",
  journal: "Ce qui a été lancé, quand, sur quel site, et avec quel résultat.",
  discussion: "Posez vos questions sur vos sites et demandez des actions.",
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
