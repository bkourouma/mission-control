/**
 * Lecture de robots.txt (lot 1 « seo-audit »). Logique PURE (analyse, correspondance des règles à la manière de Google) et un
 * chargeur qui passe par le GuardedFetcher. Aucune dépendance serveur.
 */
import { AI_BOTS, AUDIT_BOT_TOKEN, type AiBotId, type GuardedFetcher, type RobotsAccess } from "./crawl-types";

// ───────────── Types ─────────────

export type RobotsRule = { allow: boolean; pattern: string };

export type RobotsGroup = {
  /** Jetons d'agent en minuscules (« * » compris). */
  agents: string[];
  rules: RobotsRule[];
  crawlDelay: number | null;
};

export type ParsedRobots = {
  groups: RobotsGroup[];
  /** Lignes « Sitemap: » (valeurs brutes, dans l'ordre, sans doublon). */
  sitemaps: string[];
  /** Lignes invalides ; texte coupé à 200 caractères. */
  syntaxErrors: { line: number; text: string }[];
};

export type RobotsLoad = {
  status: number | null;
  bytes: number | null;
  text: string | null;
  isHtml: boolean;
  parsed: ParsedRobots | null;
  fetchError: string | null;
};

/** Google ne lit que les 500 premiers Kio (500 × 1024 octets). */
export const ROBOTS_READ_LIMIT = 512_000;

const KNOWN_IGNORED = new Set(["host", "clean-param", "request-rate", "visit-time", "noindex"]);
const MAX_ERROR_TEXT = 200;
const MAX_STORED_ERRORS = 1000;

// ───────────── Analyse ─────────────

/** Analyse le texte d'un robots.txt. Tolère BOM, CRLF, commentaires, casse et espaces. Ne lève jamais. */
export function parseRobots(text: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const syntaxErrors: { line: number; text: string }[] = [];
  const fail = (line: number, raw: string) => {
    if (syntaxErrors.length < MAX_STORED_ERRORS) syntaxErrors.push({ line, text: raw.trim().slice(0, MAX_ERROR_TEXT) });
  };

  let current: RobotsGroup | null = null;
  // Vrai tant que le groupe courant ne contient que des lignes User-agent (la suivante prolonge la liste d'agents).
  let collectingAgents = false;

  const lines = text.replace(/^﻿/, "").split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const hash = raw.indexOf("#");
    const content = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (!content) continue;
    const lineNo = i + 1;
    const colon = content.indexOf(":");
    if (colon < 0) {
      fail(lineNo, raw);
      continue;
    }
    const directive = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();

    switch (directive) {
      case "user-agent": {
        if (!value) {
          fail(lineNo, raw);
          break;
        }
        if (!current || !collectingAgents) {
          current = { agents: [], rules: [], crawlDelay: null };
          groups.push(current);
        }
        collectingAgents = true;
        current.agents.push(value.toLowerCase());
        break;
      }
      case "allow":
      case "disallow": {
        if (!current) {
          fail(lineNo, raw);
          break;
        }
        collectingAgents = false;
        // « Disallow: » vide = tout autorisé : aucune règle à retenir.
        if (value) current.rules.push({ allow: directive === "allow", pattern: value });
        break;
      }
      case "crawl-delay": {
        if (!current) {
          fail(lineNo, raw);
          break;
        }
        collectingAgents = false;
        if (!/^\d+(\.\d+)?$/.test(value)) {
          fail(lineNo, raw);
          break;
        }
        if (current.crawlDelay === null) current.crawlDelay = Number.parseFloat(value);
        break;
      }
      case "sitemap": {
        if (!value) fail(lineNo, raw);
        else if (!sitemaps.includes(value)) sitemaps.push(value);
        break;
      }
      default:
        if (!KNOWN_IGNORED.has(directive)) fail(lineNo, raw);
    }
  }
  return { groups, sitemaps, syntaxErrors };
}

// ───────────── Correspondance ─────────────

/** Normalisation simple du pourcentage-encodage : caractères non ASCII encodés, hexadécimal en majuscules, non réservés décodés. */
function normalizeEncoding(value: string): string {
  let out = "";
  for (const ch of value) {
    out += ch.charCodeAt(0) > 127 || ch === " " ? encodeURIComponent(ch) : ch;
  }
  return out.replace(/%([0-9a-fA-F]{2})/g, (_m, hex: string) => {
    const code = Number.parseInt(hex, 16);
    const ch = String.fromCharCode(code);
    return /[A-Za-z0-9\-._~]/.test(ch) ? ch : `%${hex.toUpperCase()}`;
  });
}

type CompiledRule = { allow: boolean; parts: string[]; endAnchor: boolean; length: number };

const compiledCache = new WeakMap<RobotsRule, CompiledRule>();

function compile(rule: RobotsRule): CompiledRule {
  const cached = compiledCache.get(rule);
  if (cached) return cached;
  let pattern = normalizeEncoding(rule.pattern);
  let endAnchor = false;
  if (pattern.endsWith("$")) {
    endAnchor = true;
    pattern = pattern.slice(0, -1);
  }
  const compiled = { allow: rule.allow, parts: pattern.split("*"), endAnchor, length: rule.pattern.length };
  compiledCache.set(rule, compiled);
  return compiled;
}

/** Correspondance d'un motif (jokers « * », ancre « $ ») au début du chemin, sans expression régulière (pas de retour arrière coûteux). */
function matches(rule: CompiledRule, path: string): boolean {
  const { parts, endAnchor } = rule;
  if (parts.length === 1) return endAnchor ? path === parts[0] : path.startsWith(parts[0]);
  if (!path.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  for (let i = 1; i < parts.length - 1; i++) {
    const idx = path.indexOf(parts[i], pos);
    if (idx < 0) return false;
    pos = idx + parts[i].length;
  }
  const last = parts[parts.length - 1];
  if (endAnchor) return path.length - last.length >= pos && path.endsWith(last);
  return last === "" || path.indexOf(last, pos) >= 0;
}

/** Jeton produit d'un agent : l'élément avant « / » ou un espace, en minuscules (« MissionControlAudit/1.0 » → « missioncontrolaudit »). */
function productToken(agent: string): string {
  return agent.trim().toLowerCase().split(/[/\s]/)[0] ?? "";
}

/**
 * Règles et délai du groupe retenu : groupe dont le jeton produit est EXACTEMENT celui demandé (insensible à la casse, comme Google :
 * « User-agent: bot » ne vise pas GPTBot), sinon « * ». Les groupes de même agent sont fusionnés.
 */
function groupFor(parsed: ParsedRobots, agentToken: string, starOnly = false): { rules: RobotsRule[]; crawlDelay: number | null; found: boolean } {
  const token = productToken(agentToken);
  let best = "";
  if (!starOnly) {
    for (const group of parsed.groups) {
      for (const agent of group.agents) {
        if (agent !== "*" && productToken(agent) === token) best = agent;
      }
    }
  }
  if (!best) best = "*";
  const rules: RobotsRule[] = [];
  let crawlDelay: number | null = null;
  let found = false;
  for (const group of parsed.groups) {
    if (!group.agents.some((a) => a === best || (best !== "*" && productToken(a) === productToken(best)))) continue;
    found = true;
    rules.push(...group.rules);
    if (crawlDelay === null) crawlDelay = group.crawlDelay;
  }
  return { rules, crawlDelay, found };
}

/** Le jeton peut-il explorer ce chemin (avec paramètres) ? Règle la plus spécifique gagne, Allow l'emporte à égalité. */
export function isAgentAllowed(parsed: ParsedRobots, agentToken: string, pathAndQuery: string): boolean {
  const { rules } = groupFor(parsed, agentToken);
  if (rules.length === 0) return true;
  const path = normalizeEncoding(pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`);
  let bestLength = -1;
  let allowed = true;
  for (const rule of rules) {
    const c = compile(rule);
    if (!matches(c, path)) continue;
    if (c.length > bestLength || (c.length === bestLength && c.allow)) {
      bestLength = c.length;
      allowed = c.allow;
    }
  }
  return allowed;
}

/** Crawl-delay pour ce jeton (groupe dédié), à défaut pour « * ». */
export function crawlDelayFor(parsed: ParsedRobots | null, agentToken: string): number | null {
  if (!parsed) return null;
  const own = groupFor(parsed, agentToken);
  if (own.found && own.crawlDelay !== null) return own.crawlDelay;
  return groupFor(parsed, "*", true).crawlDelay;
}

function pathAndQueryOf(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

/** Accès demandé par notre robot. `null` (robots.txt absent ou illisible) = tout autorisé. */
export function createRobotsAccess(parsed: ParsedRobots | null, token: string = AUDIT_BOT_TOKEN): RobotsAccess {
  return {
    isAllowed(url: string): boolean {
      if (!parsed) return true;
      const target = pathAndQueryOf(url);
      return target === null ? true : isAgentAllowed(parsed, token, target);
    },
    crawlDelay: crawlDelayFor(parsed, token),
  };
}

/** La racine « / » est interdite à ce jeton (groupe dédié ou « * »). */
export function isBotBlocked(parsed: ParsedRobots | null, token: string): boolean {
  return parsed ? !isAgentAllowed(parsed, token, "/") : false;
}

/** « Disallow: / » pour « * » ou Googlebot. */
export function blocksAll(parsed: ParsedRobots | null): boolean {
  return parsed ? isBotBlocked(parsed, "*") || isBotBlocked(parsed, "Googlebot") : false;
}

/** Robots d'IA suivis : vrai = bloqué. */
export function aiBotsBlocked(parsed: ParsedRobots | null): Record<AiBotId, boolean> {
  const out = {} as Record<AiBotId, boolean>;
  for (const id of Object.keys(AI_BOTS) as AiBotId[]) out[id] = isBotBlocked(parsed, AI_BOTS[id]);
  return out;
}

// ───────────── Chargement ─────────────

const NETWORK_MESSAGES: Record<string, string> = {
  BAD_URL: "adresse illisible",
  OUT_OF_SCOPE: "adresse hors du domaine du site",
  BAD_PORT: "port non autorisé",
  PRIVATE_ADDRESS: "adresse réseau privée refusée",
  DNS: "nom de domaine introuvable",
  CONNECT: "connexion impossible",
  TLS: "erreur de certificat ou de connexion sécurisée",
  TIMEOUT: "délai dépassé",
  TOO_MANY_REDIRECTS: "trop de redirections",
  ABORTED: "requête interrompue",
};

/** Message français sans secret pour une erreur de récupération (FetchGuardError reconnue par son code). */
export function describeFetchError(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && NETWORK_MESSAGES[code] ? NETWORK_MESSAGES[code] : "erreur réseau";
}

function looksLikeHtml(contentType: string, body: Buffer): boolean {
  if (/html/i.test(contentType)) return true;
  const head = body.subarray(0, 512).toString("utf8").replace(/^﻿/, "").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body");
}

/** Charge et analyse `<origine>/robots.txt`. Ne lève jamais. 4xx : pas de restriction ; 5xx ou erreur : `parsed` nul (tout autorisé). */
export async function loadRobots(fetcher: GuardedFetcher, originUrl: string): Promise<RobotsLoad> {
  const empty: RobotsLoad = { status: null, bytes: null, text: null, isHtml: false, parsed: null, fetchError: null };
  let target: string;
  try {
    target = new URL("/robots.txt", originUrl).toString();
  } catch {
    return { ...empty, fetchError: "Adresse du site illisible." };
  }
  try {
    const result = await fetcher.fetchFollow({ url: target, method: "GET", maxBytes: 512 * 1024 + 1, accept: "text/plain,*/*;q=0.5" }, { maxHops: 5 });
    const res = result.response;
    const status = res.status;
    if (status < 200 || status >= 300) {
      let fetchError: string | null = null;
      if (status >= 300 && status < 400) {
        fetchError = result.leftDomain ? "Redirection vers un autre domaine, non suivie." : result.loop ? "Boucle de redirections." : "Trop de redirections.";
      } else if (status >= 500) {
        fetchError = `Le serveur a répondu par une erreur ${status}.`;
      }
      return { ...empty, status, fetchError };
    }
    const bytes = res.truncated && res.contentLength && res.contentLength > res.bodyBytes ? res.contentLength : res.bodyBytes;
    if (looksLikeHtml(res.headers["content-type"] ?? "", res.body)) {
      return { ...empty, status, bytes, isHtml: true };
    }
    const text = res.body.subarray(0, ROBOTS_READ_LIMIT).toString("utf8").replace(/^﻿/, "");
    return { status, bytes, text, isHtml: false, parsed: parseRobots(text), fetchError: null };
  } catch (error) {
    return { ...empty, fetchError: `Le fichier robots.txt n'a pas pu être récupéré (${describeFetchError(error)}).` };
  }
}
