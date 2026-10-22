/**
 * Faits du site écrits par le robot dans `SiteAudit.siteFacts` (JSON), et leur lecture tolérante.
 *
 * `AuditSiteFacts` (types.ts, figé par le lot 0) ne suffit pas aux contrôles de portée « site » du catalogue. Ce fichier l'ÉTEND
 * de champs additifs, tous OPTIONNELS : un audit ancien, partiel ou écrit par une autre version se lit sans erreur, et les champs
 * de base gardent leur sens. Fichier AUTONOME (il n'importe que types.ts) : le lot 1 (qui écrit les faits) et le lot 2 (qui les lit
 * pour les contrôles) en ont une copie identique.
 *
 * Conventions :
 * - `robotsTxt.present` : robots.txt répond 2xx avec autre chose qu'une page HTML. `robotsTxt.valid` : présent et sans erreur de syntaxe.
 *   Un 404 donne present = false, status = 404 ; une erreur 5xx ou réseau donne present = false avec `status` / `fetchError`.
 * - `sitemaps[].found` : réponse 2xx et contenu lisible ; `urlCount` : nombre d'URL (pour un index, total de ses enfants).
 * - `certificate.validUntil` est un Date après `parseSiteFacts` (chaîne ISO dans le JSON).
 */
import type { AuditSiteFacts } from "./types";

/** Robots d'IA suivis (jetons en minuscules). */
export const AI_BOT_IDS = ["gptbot", "claudebot", "perplexitybot", "google-extended", "ccbot"] as const;
export type AiBotId = (typeof AI_BOT_IDS)[number];

export type AuditSiteFactsExtended = Omit<AuditSiteFacts, "robotsTxt" | "sitemaps" | "certificate"> & {
  robotsTxt: AuditSiteFacts["robotsTxt"] & {
    status?: number | null; // code HTTP ; null si pas de réponse
    bytes?: number | null;
    fetchError?: string | null;
    isHtml?: boolean; // une page HTML a été renvoyée à la place du fichier
    syntaxErrors?: { line: number; text: string }[]; // 20 au plus
    sitemapsDeclared?: string[];
    crawlDelay?: number | null; // pour « * » ou notre robot
    blocksAll?: boolean; // « Disallow: / » pour « * » ou Googlebot
    aiBots?: Partial<Record<AiBotId, boolean>>; // vrai = bloqué (racine interdite)
  };
  sitemaps: (AuditSiteFacts["sitemaps"][number] & {
    status?: number | null;
    declaredInRobots?: boolean;
    isIndex?: boolean;
    error?: string | null;
  })[];
  http?: {
    homeHttpStatus?: number | null; // http://domaine/ , sans suivre la redirection
    redirectsToHttps?: boolean | null; // redondant avec httpRedirectsToHttps
    redirectStatus?: number | null; // 301, 302, 307… du premier saut vers https
    error?: string | null;
  };
  certificate:
    | (NonNullable<AuditSiteFacts["certificate"]> & {
        hostnameMatch?: boolean | null;
        subjectNames?: string[];
        issuer?: string | null;
        error?: string | null;
      })
    | null;
  /** Bilan de l'exploration. */
  crawl?: {
    limitReached?: boolean; // maxPages atteint
    sitemapTruncated?: boolean;
    resourceProbes?: number; // requêtes HEAD de poids de ressources
    robotsRespected?: boolean;
    renderJs?: boolean;
    stoppedByTimeBudget?: boolean; // l'exploration s'est arrêtée faute de temps (budget global), pas faute de pages
    pagesNotCrawled?: number; // pages connues mais non explorées à l'arrêt (budget de temps)
    crawlDelayIncompatible?: string; // message français : le Crawl-delay rend l'exploration complète impossible dans le budget
  };
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const asString = (v: unknown): string | null => (typeof v === "string" ? v : null);
const asNumber = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const asBool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

function asDate(v: unknown): Date | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Copie un champ optionnel non nul seulement s'il a le bon type (aucune valeur inventée). */
function pick<T extends object>(out: T, key: string, value: unknown): void {
  if (value !== null && value !== undefined) (out as Record<string, unknown>)[key] = value;
}

/** Comme `pick`, mais conserve un null explicite (champ « nullable » : null signifie « aucune valeur », undefined « champ absent »). */
function pickN<T extends object>(out: T, key: string, value: unknown): void {
  if (value !== undefined) (out as Record<string, unknown>)[key] = value;
}

/** Forme vide : ce que lit un audit qui n'a pas (encore) de faits. */
export function emptySiteFacts(): AuditSiteFactsExtended {
  return {
    scopeDomain: "",
    robotsTxt: { present: false, valid: false, text: null },
    sitemaps: [],
    httpRedirectsToHttps: null,
    certificate: null,
  };
}

/**
 * Lit le JSON de `SiteAudit.siteFacts`. NE LÈVE JAMAIS : un JSON illisible ou vide donne `emptySiteFacts()`, un champ de
 * mauvais type est ignoré (champ optionnel) ou remplacé par sa valeur neutre (champ de base). Les dates sont des Date.
 */
export function parseSiteFacts(json: string | null | undefined): AuditSiteFactsExtended {
  const out = emptySiteFacts();
  let raw: unknown;
  try {
    raw = JSON.parse(json ?? "");
  } catch {
    return out;
  }
  if (!isObject(raw)) return out;

  out.scopeDomain = asString(raw.scopeDomain) ?? "";
  out.httpRedirectsToHttps = asBool(raw.httpRedirectsToHttps);

  if (isObject(raw.robotsTxt)) {
    const r = raw.robotsTxt;
    out.robotsTxt = { present: r.present === true, valid: r.valid === true, text: asString(r.text) };
    pickN(out.robotsTxt, "status", asNumber(r.status) ?? (r.status === null ? null : undefined));
    pickN(out.robotsTxt, "bytes", asNumber(r.bytes) ?? (r.bytes === null ? null : undefined));
    pickN(out.robotsTxt, "fetchError", asString(r.fetchError) ?? (r.fetchError === null ? null : undefined));
    pick(out.robotsTxt, "isHtml", asBool(r.isHtml));
    pickN(out.robotsTxt, "crawlDelay", asNumber(r.crawlDelay) ?? (r.crawlDelay === null ? null : undefined));
    pick(out.robotsTxt, "blocksAll", asBool(r.blocksAll));
    if (Array.isArray(r.syntaxErrors)) {
      out.robotsTxt.syntaxErrors = r.syntaxErrors.flatMap((e) => {
        if (!isObject(e)) return [];
        const line = asNumber(e.line);
        const text = asString(e.text);
        return line !== null && text !== null ? [{ line, text }] : [];
      });
    }
    if (Array.isArray(r.sitemapsDeclared)) out.robotsTxt.sitemapsDeclared = r.sitemapsDeclared.filter((u): u is string => typeof u === "string");
    if (isObject(r.aiBots)) {
      const bots: Partial<Record<AiBotId, boolean>> = {};
      for (const id of AI_BOT_IDS) {
        const b = asBool(r.aiBots[id]);
        if (b !== null) bots[id] = b;
      }
      out.robotsTxt.aiBots = bots;
    }
  }

  if (Array.isArray(raw.sitemaps)) {
    out.sitemaps = raw.sitemaps.flatMap((s) => {
      if (!isObject(s)) return [];
      const url = asString(s.url);
      if (url === null) return [];
      const item: AuditSiteFactsExtended["sitemaps"][number] = { url, found: s.found === true, urlCount: asNumber(s.urlCount) };
      pickN(item, "status", asNumber(s.status) ?? (s.status === null ? null : undefined));
      pick(item, "declaredInRobots", asBool(s.declaredInRobots));
      pick(item, "isIndex", asBool(s.isIndex));
      pickN(item, "error", asString(s.error) ?? (s.error === null ? null : undefined));
      return [item];
    });
  }

  if (isObject(raw.http)) {
    const h = raw.http;
    out.http = {};
    pickN(out.http, "homeHttpStatus", asNumber(h.homeHttpStatus) ?? (h.homeHttpStatus === null ? null : undefined));
    pickN(out.http, "redirectsToHttps", asBool(h.redirectsToHttps) ?? (h.redirectsToHttps === null ? null : undefined));
    pickN(out.http, "redirectStatus", asNumber(h.redirectStatus) ?? (h.redirectStatus === null ? null : undefined));
    pickN(out.http, "error", asString(h.error) ?? (h.error === null ? null : undefined));
  }

  if (isObject(raw.certificate)) {
    const c = raw.certificate;
    out.certificate = { valid: c.valid === true, validUntil: asDate(c.validUntil) };
    pickN(out.certificate, "hostnameMatch", asBool(c.hostnameMatch) ?? (c.hostnameMatch === null ? null : undefined));
    if (Array.isArray(c.subjectNames)) out.certificate.subjectNames = c.subjectNames.filter((n): n is string => typeof n === "string");
    pickN(out.certificate, "issuer", asString(c.issuer) ?? (c.issuer === null ? null : undefined));
    pickN(out.certificate, "error", asString(c.error) ?? (c.error === null ? null : undefined));
  }

  if (isObject(raw.crawl)) {
    const k = raw.crawl;
    out.crawl = {};
    pick(out.crawl, "limitReached", asBool(k.limitReached));
    pick(out.crawl, "sitemapTruncated", asBool(k.sitemapTruncated));
    pick(out.crawl, "resourceProbes", asNumber(k.resourceProbes));
    pick(out.crawl, "robotsRespected", asBool(k.robotsRespected));
    pick(out.crawl, "renderJs", asBool(k.renderJs));
    pick(out.crawl, "stoppedByTimeBudget", asBool(k.stoppedByTimeBudget));
    pick(out.crawl, "pagesNotCrawled", asNumber(k.pagesNotCrawled));
    pick(out.crawl, "crawlDelayIncompatible", asString(k.crawlDelayIncompatible));
  }
  return out;
}
