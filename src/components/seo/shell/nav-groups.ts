/**
 * Regroupement des entrées du menu pour l'affichage (logique pure, testée dans nav-groups.test.ts).
 * `navItems` reste la source des adresses, libellés et ordre ; ici on ne fait que ranger, sans rien perdre.
 */
import type { NavItem } from "./nav-items";

export type NavGroupId = "tous-les-sites" | "vue" | "analyse" | "contenu" | "technique" | "suivi" | "autres" | "parametres";

export interface NavGroup {
  id: NavGroupId;
  /** Null : groupe sans intitulé. */
  title: string | null;
  items: NavItem[];
}

/** Groupes d'un site, dans l'ordre d'affichage ; « autres » (null) reçoit toute entrée non prévue. */
const SITE_GROUPS: readonly { id: NavGroupId; title: string | null; ids: readonly string[] | null }[] = [
  { id: "vue", title: null, ids: ["vue-ensemble"] },
  { id: "analyse", title: "Analyse", ids: ["search-console", "bing", "trafic", "positions", "concurrents", "backlinks", "visibilite-ia"] },
  { id: "contenu", title: "Contenu", ids: ["mots-cles", "redaction", "contenus", "originalite"] },
  { id: "technique", title: "Technique", ids: ["audit", "robots"] },
  { id: "suivi", title: "Suivi et actions", ids: ["actions", "alertes", "rapports", "agent", "autopilote-site"] },
  { id: "autres", title: "Autres", ids: null },
  { id: "parametres", title: null, ids: ["parametres"] },
];

/** Range les entrées : d'abord « Tous les sites » (entrées globales), puis les groupes du site. Les groupes vides sont omis. */
export function groupNavItems(items: readonly NavItem[]): NavGroup[] {
  const global = items.filter((i) => i.section === "global");
  const rest = items.filter((i) => i.section !== "global");
  const known = new Set(SITE_GROUPS.flatMap((g) => g.ids ?? []));
  const groups: NavGroup[] = [{ id: "tous-les-sites", title: "Tous les sites", items: global }];
  for (const { id, title, ids } of SITE_GROUPS) {
    groups.push({
      id,
      title,
      items: ids ? ids.flatMap((wanted) => rest.filter((i) => i.id === wanted)) : rest.filter((i) => !known.has(i.id)),
    });
  }
  return groups.filter((g) => g.items.length > 0);
}
