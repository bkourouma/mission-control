/**
 * Sous-onglets de l'écran Audit (logique pure, sans React : testée dans audit-tabs-logic.test.ts).
 * Un onglet = une route (une page.tsx) : /seo/<site>/audit/<segment>.
 * Aucun paramètre d'adresse n'est conservé d'un onglet à l'autre : les filtres de l'explorateur, le niveau
 * des problèmes ou le choix des audits comparés n'ont de sens que dans leur onglet.
 */

export type AuditTabId = "vue-ensemble" | "problemes" | "pages" | "rapports" | "comparaison" | "vitesse" | "donnees-structurees";

export interface AuditTab {
  id: AuditTabId;
  label: string;
  /** Segment d'URL sous /audit ; chaîne vide pour « Vue d'ensemble » (la page d'accueil d'Audit). */
  segment: string;
  href: (siteId: string) => string;
}

const tab = (id: AuditTabId, label: string, segment: string): AuditTab => ({
  id,
  label,
  segment,
  href: (siteId) => `/seo/${encodeURIComponent(siteId)}/audit${segment ? `/${segment}` : ""}`,
});

/** Sous-onglets dans l'ordre d'affichage. */
export const AUDIT_TABS: readonly AuditTab[] = [
  tab("vue-ensemble", "Vue d'ensemble", ""),
  tab("problemes", "Problèmes", "problemes"),
  tab("pages", "Explorateur de pages", "pages"),
  tab("rapports", "Rapports thématiques", "rapports"),
  tab("comparaison", "Comparaison", "comparaison"),
  tab("vitesse", "Vitesse", "vitesse"),
  tab("donnees-structurees", "Données structurées", "donnees-structurees"),
];

/**
 * Sous-onglet actif d'après le chemin.
 * - /seo/<site>/audit, avec ou sans barre finale : « vue-ensemble » ;
 * - /seo/<site>/audit/<segment>[/…] : l'onglet de ce segment (sous-chemins profonds compris) ;
 * - segment inconnu sous /audit : « vue-ensemble » (la route elle-même est introuvable, aucun onglet ne doit paraître cassé) ;
 * - chemin hors de /seo/<site>/audit : null.
 */
export function activeAuditTab(pathname: string): AuditTabId | null {
  const segments = pathname.split("/").filter(Boolean); // ["seo", id, "audit", segment?, …]
  if (segments[0] !== "seo" || !segments[1] || segments[2] !== "audit") return null;
  const segment = segments[3];
  if (!segment) return "vue-ensemble";
  return AUDIT_TABS.find((t) => t.segment === segment)?.id ?? "vue-ensemble";
}
