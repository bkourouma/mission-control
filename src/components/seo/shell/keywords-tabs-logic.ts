/**
 * Sous-onglets de l'écran Mots-clés (logique pure, sans React : testée dans keywords-tabs-logic.test.ts).
 * Un onglet = une route (une page.tsx) : /seo/<site>/mots-cles/<segment>.
 */

export type KeywordsTabId = "explorer" | "idees" | "strategie" | "listes";

export interface KeywordsTab {
  id: KeywordsTabId;
  label: string;
  /** Segment d'URL sous /mots-cles ; chaîne vide pour « Explorer » (la page d'accueil de Mots-clés). */
  segment: string;
  href: (siteId: string) => string;
}

const tab = (id: KeywordsTabId, label: string, segment: string): KeywordsTab => ({
  id,
  label,
  segment,
  href: (siteId) => `/seo/${encodeURIComponent(siteId)}/mots-cles${segment ? `/${segment}` : ""}`,
});

/** Sous-onglets dans l'ordre d'affichage. */
export const KEYWORDS_TABS: readonly KeywordsTab[] = [
  tab("explorer", "Explorer", ""),
  tab("idees", "Idées", "idees"),
  tab("strategie", "Stratégie", "strategie"),
  tab("listes", "Listes", "listes"),
];

/**
 * Sous-onglet actif d'après le chemin.
 * - /seo/<site>/mots-cles, avec ou sans barre finale : « explorer » ;
 * - /seo/<site>/mots-cles/<segment>[/…] : l'onglet de ce segment (sous-chemins compris) ;
 * - segment inconnu sous /mots-cles : « explorer » ;
 * - chemin hors de /seo/<site>/mots-cles : null.
 */
export function activeKeywordsTab(pathname: string): KeywordsTabId | null {
  const segments = pathname.split("/").filter(Boolean); // ["seo", id, "mots-cles", segment?, …]
  if (segments[0] !== "seo" || !segments[1] || segments[2] !== "mots-cles") return null;
  const segment = segments[3];
  if (!segment) return "explorer";
  return KEYWORDS_TABS.find((t) => t.segment === segment)?.id ?? "explorer";
}
