/**
 * Fil d'Ariane des pages d'un site (logique pure, testée dans site-crumbs-logic.test.ts) :
 * « Projets › <site> › <section> » puis le sous-onglet s'il n'est pas celui par défaut.
 */
import type { BreadcrumbItem } from "@/components/ui/breadcrumb";
import { activeAuditTab, AUDIT_TABS } from "./audit-tabs-logic";
import { activeKeywordsTab, KEYWORDS_TABS } from "./keywords-tabs-logic";
import { activeItemId, navItems, SEO_ROOT } from "./nav-items";
import { activePositionsTab, POSITIONS_TABS } from "./positions-tabs-logic";
import { activeWritingTab, WRITING_TABS } from "./writing-tabs-logic";

const SUB_TABS = [
  { active: activeAuditTab, tabs: AUDIT_TABS },
  { active: activeKeywordsTab, tabs: KEYWORDS_TABS },
  { active: activePositionsTab, tabs: POSITIONS_TABS },
  { active: activeWritingTab, tabs: WRITING_TABS },
] as const;

/** Libellé du sous-onglet courant, ou null s'il n'y en a pas (ou si c'est la page d'accueil de la section). */
function subTabLabel(pathname: string): string | null {
  for (const { active, tabs } of SUB_TABS) {
    const id = active(pathname);
    if (!id) continue;
    const tab = tabs.find((t) => t.id === id);
    return tab && tab.segment ? tab.label : null;
  }
  return null;
}

export function siteCrumbs(site: { id: string; name: string }, pathname: string): BreadcrumbItem[] {
  const items = navItems(site.id);
  const section = items.find((i) => i.id === activeItemId(items, pathname));
  const crumbs: BreadcrumbItem[] = [
    { label: "Projets", href: SEO_ROOT },
    { label: site.name, href: `${SEO_ROOT}/${encodeURIComponent(site.id)}` },
  ];
  if (!section) return crumbs;
  const sub = subTabLabel(pathname);
  crumbs.push(sub && section.href ? { label: section.label, href: section.href } : { label: section.label });
  if (sub) crumbs.push({ label: sub });
  return crumbs;
}
