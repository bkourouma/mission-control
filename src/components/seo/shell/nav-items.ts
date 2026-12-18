/**
 * Entrées de la navigation du module SEO (logique pure, sans React : testée dans nav-items.test.ts).
 */

import { CONTENT_INVENTORY_NAV } from "@/lib/seo/content-inventory/nav";

export type NavSection = "global" | "site" | "soon";

export interface NavItem {
  id: string;
  label: string;
  /** Null pour une entrée « Bientôt » : pas de lien. */
  href: string | null;
  section: NavSection;
  disabled: boolean;
}

/** Préfixe de toutes les pages du module. */
export const SEO_ROOT = "/seo";

/** Entrées à afficher : hors site (siteId nul) ou dans un site. */
export function navItems(siteId: string | null): NavItem[] {
  // Point d'entrée unique : la boîte de réception des recommandations de tous les sites, première entrée du module.
  const superviseur: NavItem = { id: "superviseur", label: "Pilotage", href: `${SEO_ROOT}/superviseur`, section: "global", disabled: false };
  const projets: NavItem = { id: "projets", label: "Projets", href: SEO_ROOT, section: "global", disabled: false };
  const dossiers: NavItem = { id: "dossiers", label: "Dossiers", href: `${SEO_ROOT}/dossiers`, section: "global", disabled: false };
  // Journal de l'autopilote : actions automatiques de tous les sites, puis ses réglages (coupe-circuit, plafonds, budget).
  const autopilote: NavItem = { id: "autopilote", label: "Journal de l'autopilote", href: `${SEO_ROOT}/autopilote`, section: "global", disabled: false };
  const reglagesAutopilote: NavItem = {
    id: "autopilote-reglages",
    label: "Réglages de l'autopilote",
    href: `${SEO_ROOT}/autopilote/reglages`,
    section: "global",
    disabled: false,
  };
  // Suivi Bing Webmaster Tools de tous les sites sur un seul tableau.
  const bingTous: NavItem = { id: "bing-tous", label: "Bing (tous les sites)", href: `${SEO_ROOT}/bing`, section: "global", disabled: false };
  if (!siteId) {
    return [superviseur, projets, dossiers, autopilote, reglagesAutopilote, bingTous, { id: "nouveau", label: "Nouveau site", href: `${SEO_ROOT}/nouveau`, section: "global", disabled: false }];
  }
  const base = `${SEO_ROOT}/${encodeURIComponent(siteId)}`;
  const site = (id: string, label: string, suffix: string): NavItem => ({ id, label, href: `${base}${suffix}`, section: "site", disabled: false });
  return [
    superviseur,
    projets,
    dossiers,
    autopilote,
    reglagesAutopilote,
    bingTous,
    site("vue-ensemble", "Vue d'ensemble", ""),
    site("search-console", "Search Console", "/search-console"),
    site("bing", "Bing Webmaster", "/bing"),
    site("trafic", "Trafic organique", "/trafic"),
    { id: "contenus", label: CONTENT_INVENTORY_NAV.label, href: CONTENT_INVENTORY_NAV.href(siteId), section: "site", disabled: false },
    site("positions", "Positions", "/positions"),
    site("concurrents", "Concurrents", "/concurrents"),
    site("agent", "Agent SEO", "/agent"),
    site("audit", "Audit", "/audit"),
    site("mots-cles", "Mots-clés", "/mots-cles"),
    site("redaction", "Rédaction", "/redaction"),
    site("backlinks", "Backlinks", "/backlinks"),
    site("visibilite-ia", "Visibilité IA", "/visibilite-ia"),
    site("robots", "Robots", "/robots"),
    site("originalite", "Originalité", "/originalite"),
    site("alertes", "Alertes", "/alertes"),
    site("actions", "Actions", "/actions"),
    site("rapports", "Rapports", "/rapports"),
    site("autopilote-site", "Autopilote", "/autopilote"),
    site("parametres", "Paramètres", "/parametres"),
  ];
}

/** Segments de Rédaction qui sont des onglets du site (et non des identifiants de document). */
const REDACTION_TABS = new Set(["fiche-site", "optimiser"]);

const normalise = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);

/**
 * Identifiant de l'entrée active pour un chemin, ou null.
 * - « Projets » et « Nouveau site » : chemin exact ; « Dossiers » : préfixe (« /seo/dossiers » n'active jamais « Projets »).
 * - « Vue d'ensemble » : chemin exact, ou sous-chemin qu'aucune entrée plus précise ne revendique.
 * - Les autres : préfixe (le chemin lui-même ou un sous-chemin) ; si plusieurs conviennent, la plus précise l'emporte
 *   (« /seo/autopilote/reglages » active « Réglages de l'autopilote », pas « Autopilote »).
 */
export function activeItemId(items: NavItem[], pathname: string): string | null {
  const path = normalise(pathname);
  const links = items.filter((i): i is NavItem & { href: string } => i.href !== null);
  const overview = links.find((i) => i.id === "vue-ensemble");
  let best: (NavItem & { href: string }) | null = null;
  for (const item of links) {
    if (item.id === "vue-ensemble" || item.id === "projets") continue;
    if ((path === item.href || path.startsWith(`${item.href}/`)) && (best === null || item.href.length > best.href.length)) best = item;
  }
  if (best) return best.id;
  if (overview && (path === overview.href || path.startsWith(`${overview.href}/`))) return overview.id;
  const exact = links.find((i) => normalise(i.href) === path);
  return exact ? exact.id : null;
}

/** Remplace le segment siteId du chemin par un autre site, en gardant le reste ; sans site dans le chemin, renvoie la vue d'ensemble du nouveau site. Depuis un document de rédaction ou un rapport (propres à un site), retombe sur la liste du nouveau site. */
export function switchSitePath(pathname: string, newSiteId: string): string {
  const target = encodeURIComponent(newSiteId);
  const segments = normalise(pathname).split("/"); // ["", "seo", id, ...reste]
  if (segments[1] === "seo" && segments[2] && segments[2] !== "nouveau" && segments[2] !== "superviseur" && segments[2] !== "autopilote" && segments[2] !== "bing") {
    segments[2] = target;
    // Un document de rédaction appartient à un seul site : on retombe sur la liste (sinon page introuvable). Les onglets (fiche, optimisation) sont conservés.
    // Un rapport appartient à un seul site : on retombe sur la liste des rapports.
    if (segments[3] === "rapports" && segments[4]) return segments.slice(0, 4).join("/");
    if (segments[3] === "redaction" && segments[4] && !REDACTION_TABS.has(segments[4])) return segments.slice(0, 4).join("/");
    return segments.join("/");
  }
  return `${SEO_ROOT}/${target}`;
}
