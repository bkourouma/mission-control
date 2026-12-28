/** Navigation principale : groupes, entrées et entrée active (logique pure, sans React : testée dans nav-config.test.ts). */

export type NavHref = "/" | "/inbox" | "/alerts" | "/projects" | "/crm" | "/events" | "/sessions" | "/seo" | "/youtube" | "/accounts";

export interface NavEntry {
  href: NavHref;
  label: string;
  /** Libellé de la barre du bas, quand la place manque. */
  short?: string;
  /** Mots-clés de la recherche rapide. */
  keywords: string[];
}

export interface NavGroup {
  id: string;
  title: string;
  items: NavEntry[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "quotidien",
    title: "Au quotidien",
    items: [
      { href: "/", label: "Accueil", keywords: ["tableau de bord", "résumé"] },
      { href: "/inbox", label: "Boîte globale", short: "Boîte", keywords: ["mail", "emails", "messages", "courrier", "réception"] },
      { href: "/alerts", label: "Alertes", keywords: ["notifications", "rappels"] },
    ],
  },
  {
    id: "activite",
    title: "Activité",
    items: [
      { href: "/projects", label: "Projets", keywords: ["chantiers", "tâches"] },
      { href: "/crm", label: "CRM", keywords: ["contacts", "clients", "prospects"] },
      { href: "/events", label: "Événements", keywords: ["invitations", "présentations", "agenda"] },
      { href: "/sessions", label: "Sessions Claude", keywords: ["ia", "assistant"] },
    ],
  },
  {
    id: "visibilite",
    title: "Visibilité",
    items: [
      { href: "/seo", label: "SEO", keywords: ["référencement", "google", "sites"] },
      { href: "/youtube", label: "YouTube", keywords: ["vidéos", "chaîne"] },
    ],
  },
  {
    id: "reglages",
    title: "Réglages",
    items: [{ href: "/accounts", label: "Comptes", keywords: ["connexions", "messagerie", "paramètres"] }],
  },
];

export const NAV_ENTRIES: readonly NavEntry[] = NAV_GROUPS.flatMap((g) => g.items);

/** Entrées directes de la barre du bas (téléphone) ; le reste est dans le tiroir « Plus ». */
export const BOTTOM_HREFS: readonly NavHref[] = ["/", "/inbox", "/seo", "/alerts"];

export const BOTTOM_ENTRIES: readonly NavEntry[] = BOTTOM_HREFS.map((href) => NAV_ENTRIES.find((e) => e.href === href)!);

export const DRAWER_GROUPS: readonly NavGroup[] = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((e) => !BOTTOM_HREFS.includes(e.href)) })).filter(
  (g) => g.items.length > 0,
);

/** Page courante : le chemin lui-même ou un de ses sous-chemins (« / » seulement à l'identique). */
export function isNavActive(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function isDrawerActive(pathname: string): boolean {
  return DRAWER_GROUPS.some((g) => g.items.some((e) => isNavActive(e.href, pathname)));
}

export function unreadLabel(count: number): string {
  return `${count} message${count > 1 ? "s" : ""} non lu${count > 1 ? "s" : ""}`;
}
