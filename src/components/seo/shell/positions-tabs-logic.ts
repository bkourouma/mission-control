/**
 * Sous-onglets de l'écran Positions (logique pure, sans React : testée dans positions-tabs-logic.test.ts).
 * Un onglet = une route (une page.tsx) : /seo/<site>/positions/<segment>.
 */

export type PositionsTabId = "paysage" | "vue-ensemble" | "pages" | "cannibalisation" | "elements-serp";

export interface PositionsTab {
  id: PositionsTabId;
  label: string;
  /** Segment d'URL sous /positions ; chaîne vide pour « Paysage » (la page d'accueil de Positions). */
  segment: string;
  href: (siteId: string) => string;
}

const tab = (id: PositionsTabId, label: string, segment: string): PositionsTab => ({
  id,
  label,
  segment,
  href: (siteId) => `/seo/${encodeURIComponent(siteId)}/positions${segment ? `/${segment}` : ""}`,
});

/** Sous-onglets dans l'ordre d'affichage. */
export const POSITIONS_TABS: readonly PositionsTab[] = [
  tab("paysage", "Paysage", ""),
  tab("vue-ensemble", "Vue d'ensemble", "vue-ensemble"),
  tab("pages", "Pages", "pages"),
  tab("cannibalisation", "Cannibalisation", "cannibalisation"),
  tab("elements-serp", "Éléments SERP", "elements-serp"),
];

/**
 * Sous-onglet actif d'après le chemin.
 * - /seo/<site>/positions, avec ou sans barre finale : « paysage » ;
 * - /seo/<site>/positions/<segment>[/…] : l'onglet de ce segment ;
 * - segment inconnu sous /positions : « paysage » (la route elle-même est introuvable, aucun onglet ne doit paraître cassé) ;
 * - chemin hors de /seo/<site>/positions : null.
 */
export function activePositionsTab(pathname: string): PositionsTabId | null {
  const segments = pathname.split("/").filter(Boolean); // ["seo", id, "positions", segment?, …]
  if (segments[0] !== "seo" || !segments[1] || segments[2] !== "positions") return null;
  const segment = segments[3];
  if (!segment) return "paysage";
  return POSITIONS_TABS.find((t) => t.segment === segment)?.id ?? "paysage";
}

/** Paramètres d'adresse conservés quand on change de sous-onglet : période, comparaison, appareil, lieu, étiquettes. */
export const CARRIED_PARAMS = ["periode", "comparer", "appareil", "lieu", "etiquettes"] as const;

/**
 * Ajoute à `href` les réglages communs présents dans `search` (les autres paramètres, propres à un onglet, sont abandonnés).
 * `search` : texte « a=1&b=2 » (avec ou sans « ? ») ou URLSearchParams. Les valeurs vides sont ignorées.
 */
export function carryRankQuery(href: string, search: string | URLSearchParams | null | undefined): string {
  if (!search) return href;
  const source = typeof search === "string" ? new URLSearchParams(search.replace(/^\?/, "")) : search;
  const out = new URLSearchParams();
  for (const key of CARRIED_PARAMS) {
    const value = source.get(key);
    if (value) out.set(key, value);
  }
  const query = out.toString();
  return query ? `${href}?${query}` : href;
}
