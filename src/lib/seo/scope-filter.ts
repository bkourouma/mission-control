/**
 * Portée d'un site (`Site.scope`) traduite en filtre de pages, pour Search Console (URL complètes) et GA4 (chemins).
 *
 * - DOMAIN et SUBDOMAIN : aucun filtre (la propriété Search Console / GA4 correspond déjà au périmètre suivi).
 * - SUBFOLDER (`scopeValue` = « hôte/chemin », ex. « exemple.com/blog ») : les pages dont le chemin est ce dossier ou en dépend
 *   (« /blog », « /blog/article », « /blog?x=1 », mais pas « /blogger »), sur l'hôte et son « www. », en http comme en https.
 * - URL (`scopeValue` = URL complète) : CETTE page seule (mêmes variantes http/https, www, barre finale ; avec ou sans paramètres
 *   si l'URL suivie n'en contient pas), pas les pages en dessous.
 *
 * RÈGLES DE COMPARAISON (identiques en mémoire et en SQL ; un test les vérifie sur les mêmes données) :
 * 1. Le CHEMIN (et les paramètres) est SENSIBLE À LA CASSE : « /Blog/x » n'est pas dans « exemple.com/blog ». En SQL, c'est
 *    `GLOB` (sensible à la casse), jamais `LIKE` (insensible à la casse pour l'ASCII) ni `IN` sur du texte à casse libre.
 * 2. Le schéma et l'HÔTE sont comparés comme le reste, SANS tolérance de casse, mais le filtre les met en minuscules (`pageScopeRule`) et
 *    Search Console renvoie toujours des URL dont le schéma et l'hôte sont en minuscules : « https://exemple.com/blog » est donc reconnue.
 *    Une URL stockée avec un hôte en majuscules (« HTTPS://Exemple.COM/blog ») n'est PAS dans la portée, ni en mémoire ni en SQL. Choix
 *    de performance : des classes GLOB « [hH][tT]… » pour tolérer la casse de l'hôte rendaient les lectures en portée restreinte environ
 *    1,6 à 1,9 fois plus lentes (mesuré sur 1,46 M de lignes) ; un préfixe littéral reste à +10 à 20 % du LIKE d'origine.
 * 3. FORME ENCODÉE : Search Console renvoie des URL encodées en pourcentage (« /caf%C3%A9 », « /a%20b »). Le chemin du FILTRE est
 *    ramené à cette forme canonique par `canonicalPath` : caractères hors ASCII et espaces encodés en UTF-8 (« café » → « caf%C3%A9 »),
 *    chiffres hexadécimaux en majuscules (« %c3 » → « %C3 »), octets NON RÉSERVÉS décodés (« %41 » → « A », « %7E » → « ~ »), octets
 *    réservés laissés encodés (« %2F » reste « %2F » : ce n'est pas une barre de dossier). Saisir « exemple.com/café »,
 *    « exemple.com/caf%C3%A9 » ou « exemple.com/caf%c3%a9 » donne donc la même portée. Les DONNÉES ne sont pas modifiées : on suppose
 *    les URL de Search Console et les chemins de GA4 déjà dans cette forme (encodage Google, hexadécimal en majuscules).
 * 4. Aucune valeur n'est concaténée dans le SQL : tout passe par des paramètres ; les jokers GLOB (« * », « ? », « [ ») du filtre
 *    sont neutralisés en les mettant entre crochets (GLOB n'a pas de caractère d'échappement).
 *
 * Logique pure : `matchesGscPage` / `matchesLandingPath` servent aux tests et aux filtres en mémoire ; `gscPageScopeSql` et
 * `landingPathScopeSql` produisent le même filtre en SQL.
 */
import { Prisma } from "@/generated/prisma/client";
import type { SiteScope } from "@/lib/seo/types";

export interface PageScopeRule {
  kind: "SUBFOLDER" | "URL";
  /** Hôtes acceptés dans les URL Search Console (domaine suivi, avec et sans « www. »), en minuscules. */
  hosts: string[];
  /** Chemin canonique (forme encodée, voir `canonicalPath`), sans barre finale, « /blog » ; vide pour la racine d'un site (URL « https://exemple.com/ »). */
  path: string;
  /** Paramètres de l'URL suivie (« ?a=1 »), vides le plus souvent. Pour URL seulement. */
  query: string;
}

/**
 * Neutralise les jokers GLOB : « * », « ? » et « [ » deviennent « [*] », « [?] » et « [[] » (le reste, y compris « ] », est littéral
 * hors crochets). GLOB étant sensible à la casse, le texte garde sa casse.
 */
export function escapeGlob(text: string): string {
  return text.replace(/[*?[]/g, (c) => `[${c}]`);
}

const trimSlashes = (path: string) => path.replace(/\/+$/, "");

/** Caractères non réservés (RFC 3986) : leur forme encodée « %41 » est équivalente à « A » et se décode. */
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/**
 * Forme canonique d'un chemin (ou de paramètres) : encodage de Search Console. Octets non réservés décodés, autres « %XX » gardés avec
 * des majuscules, caractères hors ASCII, espaces et caractères interdits encodés en UTF-8, « % » isolé encodé en « %25 ».
 * Idempotente : `canonicalPath(canonicalPath(x)) === canonicalPath(x)`.
 */
export function canonicalPath(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const ch = text[i];
    if (ch === "%") {
      const hex = text.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        const code = parseInt(hex, 16);
        const decoded = String.fromCharCode(code);
        out += code < 0x80 && UNRESERVED.test(decoded) ? decoded : `%${hex.toUpperCase()}`;
        i += 3;
      } else {
        out += "%25";
        i += 1;
      }
      continue;
    }
    const unit = String.fromCodePoint(text.codePointAt(i)!);
    try {
      out += encodeURI(unit);
    } catch {
      out += unit; // caractère isolé invalide (demi-paire de substitution) : gardé tel quel
    }
    i += unit.length;
  }
  return out;
}

/** Règle de filtrage d'une portée, ou null quand toute la propriété est suivie (ou si la valeur est inexploitable). */
export function pageScopeRule(scope: SiteScope, scopeValue: string): PageScopeRule | null {
  const value = scopeValue.trim();
  if (scope === "SUBFOLDER") {
    const slash = value.indexOf("/");
    if (slash <= 0) return null;
    const host = value.slice(0, slash).toLowerCase().replace(/^www\./, "");
    const path = trimSlashes(canonicalPath(value.slice(slash).replace(/[?#].*$/, "")));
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
    return { kind: "URL", hosts: [host, `www.${host}`], path: trimSlashes(canonicalPath(url.pathname)), query: canonicalPath(url.search) };
  }
  return null;
}

/** Début des URL acceptées, en minuscules : « https://exemple.com », « https://www.exemple.com », « http://… » (sans le chemin). */
function origins(rule: PageScopeRule): string[] {
  return rule.hosts.flatMap((h) => [`https://${h}`, `http://${h}`]);
}

/** Ce qui suit l'origine (ou, pour GA4, le chemin entier) : valeurs exactes et débuts acceptés. Sensible à la casse. */
interface PathTerms {
  exact: string[];
  prefix: string[];
}

/** Termes du chemin d'une URL Search Console, après l'origine. */
function gscPathTerms(rule: PageScopeRule): PathTerms {
  const p = rule.path;
  if (rule.kind === "SUBFOLDER") return { exact: [p, `${p}/`], prefix: [`${p}/`, `${p}?`] };
  if (rule.query) return { exact: [`${p}${rule.query}`, `${p}/${rule.query}`], prefix: [] };
  return { exact: [p, `${p}/`], prefix: [`${p}?`, `${p}/?`] };
}

/** Termes d'un chemin d'arrivée GA4 (« /blog/article?x=1 »). */
function landingTerms(rule: PageScopeRule): PathTerms {
  const p = rule.path;
  if (rule.kind === "SUBFOLDER") return { exact: [p, `${p}/`], prefix: [`${p}/`, `${p}?`] };
  if (rule.query) return { exact: [`${p}${rule.query}`, `${p}/${rule.query}`], prefix: [] };
  return { exact: [p === "" ? "/" : p, `${p}/`], prefix: [`${p}?`, `${p}/?`] };
}

/** Motifs GLOB (origine insensible à la casse, chemin sensible) acceptés pour la colonne « page » de Search Console. */
export function gscPageScopeGlobs(rule: PageScopeRule): string[] {
  const { exact, prefix } = gscPathTerms(rule);
  return origins(rule).flatMap((origin) => {
    const head = escapeGlob(origin);
    return [...exact.map((t) => `${head}${escapeGlob(t)}`), ...prefix.map((t) => `${head}${escapeGlob(t)}*`)];
  });
}

/**
 * Condition SQL sur une colonne d'URL complète, à ajouter par `AND`. `col` est un identifiant écrit par le code (`Prisma.sql`),
 * jamais une valeur venue de l'extérieur. Exemple : `AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}`.
 */
export function gscPageScopeSql(col: Prisma.Sql, rule: PageScopeRule): Prisma.Sql {
  const parts = gscPageScopeGlobs(rule).map((pattern) => Prisma.sql`${col} GLOB ${pattern}`);
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

/** Même filtre en mémoire pour une URL complète de Search Console : origine insensible à la casse, chemin sensible. */
export function matchesGscPage(page: string, rule: PageScopeRule): boolean {
  const { exact, prefix } = gscPathTerms(rule);
  return origins(rule).some((origin) => {
    if (!page.startsWith(origin)) return false;
    const rest = page.slice(origin.length);
    return exact.includes(rest) || prefix.some((t) => rest.startsWith(t));
  });
}

/** Chemin d'arrivée GA4 (« /blog/article?x=1 ») dans la portée ? GA4 ne donne pas l'hôte : seul le chemin est comparé (sensible à la casse). */
export function matchesLandingPath(landingPage: string, rule: PageScopeRule): boolean {
  const path = landingPage.replace(/#.*$/, "");
  const [pathOnly, ...rest] = path.split("?");
  const query = rest.length ? `?${rest.join("?")}` : "";
  const clean = trimSlashes(pathOnly);
  if (rule.kind === "SUBFOLDER") return clean === rule.path || clean.startsWith(`${rule.path}/`);
  return clean === rule.path && (rule.query ? query === rule.query : true);
}

/** Condition SQL équivalente sur la colonne des chemins GA4 (`landingPage`), sensible à la casse (GLOB). */
export function landingPathScopeSql(col: Prisma.Sql, rule: PageScopeRule): Prisma.Sql {
  const { exact, prefix } = landingTerms(rule);
  const parts = [...exact.map((t) => escapeGlob(t)), ...prefix.map((t) => `${escapeGlob(t)}*`)].map((pattern) => Prisma.sql`${col} GLOB ${pattern}`);
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

/** Règle de filtrage du site, lue en base (une lecture d'une ligne). null : site inconnu ou portée sans filtre. */
export async function loadPageScopeRule(siteId: string): Promise<PageScopeRule | null> {
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { scope: true, scopeValue: true } });
  return site ? pageScopeRule(site.scope as SiteScope, site.scopeValue) : null;
}
