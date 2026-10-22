/**
 * Sous-onglets de l'écran Rédaction (logique pure, sans React : testée dans writing-tabs-logic.test.ts).
 * Un onglet = une route (une page.tsx) : /seo/<site>/redaction/<segment>.
 */

export type WritingTabId = "documents" | "fiche-site" | "optimiser";

export interface WritingTab {
  id: WritingTabId;
  label: string;
  /** Segment d'URL sous /redaction ; chaîne vide pour « Documents » (la page d'accueil de Rédaction). */
  segment: string;
  href: (siteId: string) => string;
}

const tab = (id: WritingTabId, label: string, segment: string): WritingTab => ({
  id,
  label,
  segment,
  href: (siteId) => `/seo/${encodeURIComponent(siteId)}/redaction${segment ? `/${segment}` : ""}`,
});

/** Sous-onglets dans l'ordre d'affichage. */
export const WRITING_TABS: readonly WritingTab[] = [
  tab("documents", "Documents", ""),
  tab("fiche-site", "Fiche du site", "fiche-site"),
  tab("optimiser", "Optimiser une page", "optimiser"),
];

/**
 * Sous-onglet actif d'après le chemin.
 * - /seo/<site>/redaction, avec ou sans barre finale : « documents » ;
 * - /seo/<site>/redaction/<segment>[/…] : l'onglet de ce segment ;
 * - tout autre segment, dont l'identifiant d'un document (/redaction/<docId>) : « documents » ;
 * - chemin hors de /seo/<site>/redaction : null.
 */
export function activeWritingTab(pathname: string): WritingTabId | null {
  const segments = pathname.split("/").filter(Boolean); // ["seo", id, "redaction", segment?, …]
  if (segments[0] !== "seo" || !segments[1] || segments[2] !== "redaction") return null;
  const segment = segments[3];
  if (!segment) return "documents";
  return WRITING_TABS.find((t) => t.segment === segment)?.id ?? "documents";
}
