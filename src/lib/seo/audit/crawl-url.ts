/**
 * Portée, normalisation et règles d'URL du robot d'exploration. Logique pure, sans réseau.
 */
import { normalizeHost } from "@/lib/search";
import { matchesGscPage, pageScopeRule } from "@/lib/seo/scope-filter";
import type { CrawlSite, ScopeMatcher, UrlNormalizer } from "./crawl-types";

// ───────────── Portée ─────────────

/** Hôte (normalisé : minuscules, sans « www. ») d'une adresse http(s), ou null. */
function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return normalizeHost(u.hostname);
  } catch {
    return null;
  }
}

/**
 * Portée du robot.
 * - DOMAIN et SUBDOMAIN : tout le domaine du site (avec ou sans « www. »).
 * - SUBFOLDER et URL : en plus, la règle de portée du site (`scope-filter.ts`, sensible à la casse, variantes http/https, www et
 *   barre finale). Si la valeur de portée est inexploitable, on retombe sur le domaine entier (on ne restreint pas à l'aveugle).
 */
export function createScopeMatcher(site: CrawlSite): ScopeMatcher {
  const domain = normalizeHost(site.domain);
  const inDomain = (url: string) => hostOf(url) === domain;
  const rule = site.scope === "SUBFOLDER" || site.scope === "URL" ? pageScopeRule(site.scope, site.scopeValue) : null;
  const originUrl = `https://${domain}/`;

  let startUrl = originUrl;
  if (rule?.kind === "SUBFOLDER") startUrl = `https://${domain}${rule.path}`;
  else if (rule?.kind === "URL") startUrl = site.scopeValue.trim();

  return {
    inDomain,
    inScope: (url) => inDomain(url) && (rule === null || matchesGscPage(url, rule)),
    startUrl,
    originUrl,
  };
}

// ───────────── Normalisation ─────────────

const MAX_URL_LENGTH = 2000;

/** Nom de paramètre décodé (tolérant aux « % » invalides). */
function paramName(pair: string): string {
  const raw = pair.split("=", 1)[0];
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

/**
 * Normaliseur d'adresses : absolue (par rapport à `base`), http(s) seulement, sans fragment, sans identifiants (user:pass@ → null),
 * hôte en minuscules sans point final, port par défaut retiré, chemin vide = « / ». Les paramètres listés dans `stripParams` sont
 * supprimés (nom exact sans tenir compte de la casse ; un nom finissant par « * » est un préfixe : « utm_* »), l'ordre des autres est
 * conservé. La casse du chemin et la barre finale ne sont pas modifiées. Null au-delà de 2000 caractères.
 */
export function createUrlNormalizer(opts: { stripParams: string[] }): UrlNormalizer {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const p of opts.stripParams) {
    const name = p.trim().toLowerCase();
    if (!name) continue;
    if (name.endsWith("*")) prefixes.push(name.slice(0, -1));
    else exact.add(name);
  }
  const stripped = (name: string) => {
    const n = name.toLowerCase();
    return exact.has(n) || prefixes.some((pre) => n.startsWith(pre));
  };

  return (raw, base) => {
    let u: URL;
    try {
      u = new URL(raw.trim(), base);
    } catch {
      return null;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    if (u.hostname.endsWith(".")) u.hostname = u.hostname.replace(/\.+$/, "");
    if (!u.hostname) return null;
    u.hash = "";
    if (u.search) {
      const kept = u.search
        .slice(1)
        .split("&")
        .filter((pair) => pair !== "" && !stripped(paramName(pair)));
      u.search = kept.length ? `?${kept.join("&")}` : "";
    }
    const out = u.href.replace(/\?$/, ""); // « ? » orphelin
    return out.length > MAX_URL_LENGTH ? null : out;
  };
}

// ───────────── Règles d'inclusion / d'exclusion ─────────────

/**
 * Règles d'URL, à la manière de robots.txt (texte d'aide de l'écran) :
 * - Un motif se compare au chemin suivi des paramètres de l'adresse (« /blog/article?page=2 »), en tenant compte des majuscules.
 * - Le motif part du début du chemin : « /blog/ » couvre « /blog/article » mais pas « /autre/blog/ ».
 * - « * » remplace n'importe quelle suite de caractères : « /*?session= » couvre toute adresse qui contient « ?session= ».
 * - « $ » à la fin du motif impose la fin de l'adresse : « /*.pdf$ » couvre les adresses qui finissent par « .pdf ».
 * - Sans « $ », le motif est un début : il couvre tout ce qui commence ainsi.
 * - Inclusions : si la liste n'est pas vide, seules les adresses qui correspondent à AU MOINS un motif sont explorées.
 * - Exclusions : une adresse qui correspond à un motif d'exclusion n'est pas explorée, même si elle est incluse (l'exclusion l'emporte).
 * - Les motifs vides sont ignorés.
 * Renvoie vrai si l'adresse peut être explorée.
 */
export function compileUrlRules(include: string[], exclude: string[]): (url: string) => boolean {
  const compile = (pattern: string): RegExp | null => {
    const p = pattern.trim();
    if (!p) return null;
    const anchored = p.endsWith("$");
    const body = anchored ? p.slice(0, -1) : p;
    const source = body
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    return new RegExp(`^${source}${anchored ? "$" : ""}`, "s");
  };
  const inc = include.map(compile).filter((r): r is RegExp => r !== null);
  const exc = exclude.map(compile).filter((r): r is RegExp => r !== null);

  return (url) => {
    let target: string;
    try {
      const u = new URL(url);
      target = u.pathname + u.search;
    } catch {
      return inc.length === 0 && exc.length === 0;
    }
    if (inc.length > 0 && !inc.some((r) => r.test(target))) return false;
    return !exc.some((r) => r.test(target));
  };
}
