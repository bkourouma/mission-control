/**
 * Portée d'un site (`Site.scope`) traduite en filtre de pages, pour Search Console (URL complètes) et GA4 (chemins).
 *
 * - DOMAIN et SUBDOMAIN : aucun filtre (la propriété Search Console / GA4 correspond déjà au périmètre suivi).
 * - SUBFOLDER (`scopeValue` = « hôte/chemin », ex. « exemple.com/blog ») : les pages dont le chemin est ce dossier ou en dépend
 *   (« /blog », « /blog/article », « /blog?x=1 », mais pas « /blogger »), sur l'hôte et son « www. », en http comme en https.
 * - URL (`scopeValue` = URL complète) : CETTE page seule (mêmes variantes http/https, www, barre finale ; avec ou sans paramètres
 *   si l'URL suivie n'en contient pas), pas les pages en dessous.
 *
 * Logique pure : `matchesGscPage` / `matchesLandingPath` servent aux tests et aux filtres en mémoire ; `gscPageScopeSql` produit le
 * même filtre en SQL (aucune valeur n'est concaténée : tout passe par des paramètres, les jokers LIKE sont échappés).
 */
import { Prisma } from "@/generated/prisma/client";
import type { SiteScope } from "@/lib/seo/types";

export interface PageScopeRule {
  kind: "SUBFOLDER" | "URL";
  /** Hôtes acceptés dans les URL Search Console (domaine suivi, avec et sans « www. »). */
  hosts: string[];
  /** Chemin normalisé, sans barre finale, « /blog » ; vide pour la racine d'un site (URL « https://exemple.com/ »). */
  path: string;
  /** Paramètres de l'URL suivie (« ?a=1 »), vides le plus souvent. Pour URL seulement. */
  query: string;
}

/** Échappe les jokers de LIKE (« % », « _ ») et le caractère d'échappement lui-même (« \ »). */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const trimSlashes = (path: string) => path.replace(/\/+$/, "");

/** Règle de filtrage d'une portée, ou null quand toute la propriété est suivie (ou si la valeur est inexploitable). */
export function pageScopeRule(scope: SiteScope, scopeValue: string): PageScopeRule | null {
  const value = scopeValue.trim();
  if (scope === "SUBFOLDER") {
    const slash = value.indexOf("/");
    if (slash <= 0) return null;
    const host = value.slice(0, slash).toLowerCase().replace(/^www\./, "");
    const path = trimSlashes(value.slice(slash).replace(/[?#].*$/, ""));
    if (!host || !path) return null;
    return { kind: "SUBFOLDER", hosts: [host, `www.${host}`], path, query: "" };
  }
  if (scope === "URL") {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return null;
    return { kind: "URL", hosts: [host, `www.${host}`], path: trimSlashes(decodeSafe(url.pathname)), query: url.search };
  }
  return null;
}

function decodeSafe(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

/** Début des URL acceptées : « https://exemple.com », « https://www.exemple.com », « http://… » (sans le chemin). */
function origins(rule: PageScopeRule): string[] {
  return rule.hosts.flatMap((h) => [`https://${h}`, `http://${h}`]);
}

/** Valeurs exactes et motifs LIKE (déjà échappés, avec ESCAPE '\') acceptés pour la colonne « page » de Search Console. */
export function gscPageScopeTerms(rule: PageScopeRule): { exact: string[]; like: string[] } {
  const exact: string[] = [];
  const like: string[] = [];
  for (const origin of origins(rule)) {
    const base = `${origin}${rule.path}`;
    if (rule.kind === "SUBFOLDER") {
      exact.push(base, `${base}/`);
      like.push(`${escapeLike(base)}/%`, `${escapeLike(base)}?%`);
    } else if (rule.query) {
      exact.push(`${base}${rule.query}`, `${base}/${rule.query}`);
    } else {
      exact.push(base, `${base}/`);
      like.push(`${escapeLike(base)}?%`, `${escapeLike(base)}/?%`);
    }
  }
  return { exact, like };
}

/**
 * Condition SQL sur une colonne d'URL complète, à ajouter par `AND`. `col` est un identifiant écrit par le code (`Prisma.sql`),
 * jamais une valeur venue de l'extérieur. Exemple : `AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}`.
 */
export function gscPageScopeSql(col: Prisma.Sql, rule: PageScopeRule): Prisma.Sql {
  const { exact, like } = gscPageScopeTerms(rule);
  const parts: Prisma.Sql[] = [Prisma.sql`${col} IN (${Prisma.join(exact)})`];
  for (const pattern of like) parts.push(Prisma.sql`${col} LIKE ${pattern} ESCAPE '\\'`);
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

/** Même filtre en mémoire pour une URL complète de Search Console (sensible à la casse du chemin, comme les URL). */
export function matchesGscPage(page: string, rule: PageScopeRule): boolean {
  const { exact, like } = gscPageScopeTerms(rule);
  if (exact.includes(page)) return true;
  return like.some((pattern) => {
    // Motifs de la forme « base/% », « base?% » ou « base/?% » : on compare au préfixe sans le joker final.
    const prefix = pattern.slice(0, -1).replace(/\\([\\%_])/g, "$1");
    return page.startsWith(prefix);
  });
}

/** Chemin d'arrivée GA4 (« /blog/article?x=1 ») dans la portée ? GA4 ne donne pas l'hôte : seul le chemin est comparé. */
export function matchesLandingPath(landingPage: string, rule: PageScopeRule): boolean {
  const path = landingPage.replace(/#.*$/, "");
  const [pathOnly, ...rest] = path.split("?");
  const query = rest.length ? `?${rest.join("?")}` : "";
  const clean = trimSlashes(pathOnly);
  if (rule.kind === "SUBFOLDER") return clean === rule.path || clean.startsWith(`${rule.path}/`);
  return clean === rule.path && (rule.query ? query === rule.query : true);
}

/** Condition SQL équivalente sur la colonne des chemins GA4 (`landingPage`). */
export function landingPathScopeSql(col: Prisma.Sql, rule: PageScopeRule): Prisma.Sql {
  const p = rule.path;
  if (rule.kind === "SUBFOLDER") {
    return Prisma.sql`(${col} IN (${p}, ${`${p}/`}) OR ${col} LIKE ${`${escapeLike(p)}/%`} ESCAPE '\\' OR ${col} LIKE ${`${escapeLike(p)}?%`} ESCAPE '\\')`;
  }
  if (rule.query) return Prisma.sql`${col} IN (${`${p}${rule.query}`}, ${`${p}/${rule.query}`})`;
  const root = p === "" ? "/" : p;
  return Prisma.sql`(${col} IN (${root}, ${`${p}/`}) OR ${col} LIKE ${`${escapeLike(p)}?%`} ESCAPE '\\' OR ${col} LIKE ${`${escapeLike(p)}/?%`} ESCAPE '\\')`;
}

/** Règle de filtrage du site, lue en base (une lecture d'une ligne). null : site inconnu ou portée sans filtre. */
export async function loadPageScopeRule(siteId: string): Promise<PageScopeRule | null> {
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { scope: true, scopeValue: true } });
  return site ? pageScopeRule(site.scope as SiteScope, site.scopeValue) : null;
}
