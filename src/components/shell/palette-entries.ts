/**
 * Entrées de la recherche rapide (logique pure, testée dans palette-entries.test.ts).
 * Uniquement de la navigation et le choix du thème : rien qui écrive ou déclenche un traitement.
 */

import { AUDIT_TABS } from "@/components/seo/shell/audit-tabs-logic";
import { KEYWORDS_TABS } from "@/components/seo/shell/keywords-tabs-logic";
import { navItems } from "@/components/seo/shell/nav-items";
import { POSITIONS_TABS } from "@/components/seo/shell/positions-tabs-logic";
import { WRITING_TABS } from "@/components/seo/shell/writing-tabs-logic";
import { NAV_GROUPS, type NavHref } from "./nav-config";

export type ThemeValue = "light" | "dark" | "system";
export type PaletteIcon = NavHref | "page" | "site" | ThemeValue;

export interface PaletteSite {
  id: string;
  name: string;
  domain: string;
}

export interface PaletteEntry {
  id: string;
  label: string;
  group: string;
  keywords: string[];
  icon: PaletteIcon;
  href?: string;
  theme?: ThemeValue;
}

/** Segments sous /seo qui sont des pages du module, pas des sites. */
const SEO_PAGES = new Set(["superviseur", "nouveau", "dossiers", "autopilote", "bing", "operations"]);

export function currentSiteId(pathname: string): string | null {
  const [root, segment] = pathname.split("/").filter(Boolean);
  if (root !== "seo" || !segment || SEO_PAGES.has(segment)) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Pages secondaires, rattachées à une entrée principale. */
const SUB_PAGES: readonly { href: string; label: string; icon: NavHref; keywords: string[] }[] = [
  { href: "/crm/contacts", label: "Prospects", icon: "/crm", keywords: ["contacts", "clients", "crm"] },
  { href: "/crm/demandes", label: "Demandes des sites", icon: "/crm", keywords: ["formulaires", "crm"] },
  { href: "/crm/products", label: "Produits & Services", icon: "/crm", keywords: ["offres", "catalogue", "crm"] },
  { href: "/events/campaigns", label: "Campagnes d'événements", icon: "/events", keywords: ["invitations"] },
  { href: "/youtube/ideas", label: "Idées de vidéos", icon: "/youtube", keywords: ["youtube", "sujets"] },
];

const SITE_TABS: Record<string, readonly { id: string; label: string; segment: string; href: (siteId: string) => string }[]> = {
  audit: AUDIT_TABS,
  "mots-cles": KEYWORDS_TABS,
  positions: POSITIONS_TABS,
  redaction: WRITING_TABS,
};

const THEMES: readonly { value: ThemeValue; label: string }[] = [
  { value: "light", label: "Thème clair" },
  { value: "dark", label: "Thème sombre" },
  { value: "system", label: "Thème du système" },
];

export function paletteEntries({ pathname, sites = [] }: { pathname: string; sites?: readonly PaletteSite[] }): PaletteEntry[] {
  const pages: PaletteEntry[] = NAV_GROUPS.flatMap((g) =>
    g.items.map((e) => ({ id: `page:${e.href}`, label: e.label, group: "Pages", keywords: [...e.keywords, g.title], icon: e.href, href: e.href })),
  );
  pages.push(...SUB_PAGES.map((p) => ({ id: `page:${p.href}`, label: p.label, group: "Pages", keywords: p.keywords, icon: p.icon, href: p.href })));

  const siteId = currentSiteId(pathname);
  const current: PaletteEntry[] = [];
  if (siteId) {
    const site = sites.find((s) => s.id === siteId);
    const group = site ? `Site : ${site.name}` : "Site ouvert";
    for (const item of navItems(siteId)) {
      if (item.section !== "site" || !item.href) continue;
      current.push({ id: `section:${item.id}`, label: item.label, group, keywords: ["seo"], icon: "page", href: item.href });
      for (const tab of SITE_TABS[item.id] ?? []) {
        if (!tab.segment) continue; // l'onglet d'accueil est la section elle-même
        current.push({ id: `tab:${item.id}:${tab.id}`, label: `${item.label} › ${tab.label}`, group, keywords: ["seo"], icon: "page", href: tab.href(siteId) });
      }
    }
  }

  const siteEntries: PaletteEntry[] = sites.map((s) => ({
    id: `site:${s.id}`,
    label: s.name,
    group: "Sites SEO",
    keywords: [s.domain, "seo", "site"],
    icon: "site",
    href: `/seo/${encodeURIComponent(s.id)}`,
  }));

  const seo: PaletteEntry[] = navItems(null).flatMap((item) =>
    item.href && item.href !== "/seo"
      ? [{ id: `seo:${item.id}`, label: item.label, group: "Module SEO", keywords: ["seo"], icon: "page" as const, href: item.href }]
      : [],
  );
  seo.push({ id: "seo:operations", label: "Opérations SEO", group: "Module SEO", keywords: ["seo"], icon: "page", href: "/seo/operations" });

  const themes: PaletteEntry[] = THEMES.map((t) => ({
    id: `theme:${t.value}`,
    label: t.label,
    group: "Apparence",
    keywords: ["couleurs", "affichage", "mode"],
    icon: t.value,
    theme: t.value,
  }));

  return [...pages, ...current, ...siteEntries, ...seo, ...themes];
}
