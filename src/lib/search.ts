/**
 * Mots-clés et positions Google (Search Console) — types partagés et calculs purs.
 * Aucun accès réseau ni variable d'environnement : importable côté navigateur et testable tel quel.
 * Le client Google (serveur) est dans `gsc.ts`.
 */
import { DEFAULT_RANGE, type Range } from "@/lib/analytics";

/** Search Console ne donne que des JOURNÉES entières (jamais l'heure) : « 24 heures » devient « 7 jours ». */
export type SearchRange = Exclude<Range, "24h">;
export const SEARCH_RANGE_DAYS: Record<SearchRange, number> = { "7d": 7, "30d": 30, "90d": 90 };

export const searchRangeOf = (range: Range): SearchRange => (range === "24h" ? DEFAULT_RANGE : range) as SearchRange;

/**
 * Les données de Search Console arrivent avec 2 à 3 jours de retard : la dernière journée complète est celle d'avant-hier.
 * Les dates sont celles du fuseau du Pacifique (America/Los_Angeles) : c'est ainsi que Google les compte.
 */
export const SEARCH_LAG_DAYS = 2;

export interface SearchWindow {
  start: string; // AAAA-MM-JJ
  end: string;
  prevStart: string;
  prevEnd: string;
  days: number;
}

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** « Aujourd'hui » dans le fuseau du Pacifique, en AAAA-MM-JJ. */
function pacificToday(now: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function searchWindow(range: SearchRange, now: number): SearchWindow {
  const days = SEARCH_RANGE_DAYS[range];
  const endMs = Date.parse(`${pacificToday(now)}T00:00:00Z`) - SEARCH_LAG_DAYS * DAY_MS;
  const startMs = endMs - (days - 1) * DAY_MS;
  return { start: isoDay(startMs), end: isoDay(endMs), prevStart: isoDay(startMs - days * DAY_MS), prevEnd: isoDay(startMs - DAY_MS), days };
}

// ── Types de réponse ─────────────────────────────────────────

export interface SearchTotals {
  clicks: number;
  impressions: number;
  /** 0 à 1 */
  ctr: number;
  /** Position moyenne (1 = tout en haut). */
  position: number;
}

export interface SearchRow extends SearchTotals {
  /** La requête (mot-clé) ou l'adresse de la page. */
  key: string;
  /** Même ligne sur la période précédente ; null = absente (nouvelle). */
  prev: SearchTotals | null;
}

export interface SearchDto {
  configured: true;
  status: "ok";
  property: string;
  range: SearchRange;
  period: { start: string; end: string };
  previousPeriod: { start: string; end: string };
  totals: SearchTotals;
  previous: SearchTotals;
  queries: SearchRow[];
  pages: SearchRow[];
  fetchedAt: string;
}

/** Search Console est configuré mais ne peut pas répondre pour ce site (et on dit pourquoi, avec de quoi agir). */
export interface SearchUnavailableDto {
  configured: true;
  status: "no-domain" | "no-property";
  /** Adresse du compte de service : à ajouter dans Search Console (non secrète). */
  serviceAccount: string;
  domain: string;
  /** Propriétés que le compte voit déjà (aide à repérer une faute de frappe de domaine). */
  visibleProperties: string[];
}

export interface SearchNotConfiguredDto {
  configured: false;
}

export interface KeywordPoint {
  date: string;
  clicks: number;
  impressions: number;
  position: number;
}

export interface KeywordDto {
  query: string;
  range: SearchRange;
  period: { start: string; end: string };
  points: KeywordPoint[];
}

// ── Associer un site à une propriété Search Console ──────────

export interface GscProperty {
  siteUrl: string;
  permissionLevel?: string;
}

/** « https://www.Exemple.com/page » → « exemple.com ». */
export function normalizeHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^sc-domain:/, "")
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
}

/**
 * Trouve la propriété Search Console d'un site à partir de son domaine (celui saisi dans Umami).
 * Une propriété « domaine » (sc-domain:exemple.com) couvre aussi les sous-domaines ; une propriété « préfixe d'URL »
 * (https://www.exemple.com/) ne couvre que son adresse. Préférence : domaine exact > domaine parent > https > http.
 */
export function matchProperty(properties: GscProperty[], siteDomain: string): string | null {
  const domain = normalizeHost(siteDomain);
  if (!domain) return null;
  let best: { url: string; score: number } | null = null;
  for (const p of properties) {
    if (p.permissionLevel === "siteUnverifiedUser") continue; // pas de droit de lecture
    const host = normalizeHost(p.siteUrl);
    let score = 0;
    if (p.siteUrl.startsWith("sc-domain:")) {
      if (host === domain) score = 4;
      else if (domain.endsWith(`.${host}`)) score = 3;
    } else if (host === domain) {
      score = p.siteUrl.startsWith("https://") ? 2 : 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { url: p.siteUrl, score };
  }
  return best?.url ?? null;
}

// ── Évolution et affichage ───────────────────────────────────

/** Gain de places par rapport à la période précédente : positif = on a monté (1,0 = une place de mieux). null = pas comparable. */
export function positionGain(current: number, previous: number | null | undefined): number | null {
  if (previous === null || previous === undefined || previous <= 0) return null;
  return Math.round((previous - current) * 10) / 10;
}

/** 4.27 → « 4,3 » ; une position n'a de sens qu'avec une décimale. */
export const formatPosition = (position: number): string => (position > 0 ? position.toFixed(1).replace(".", ",") : "—");

/** 0.0234 → « 2,3 % » */
export const formatCtr = (ctr: number): string => `${(ctr * 100).toFixed(1).replace(".", ",")} %`;

/** Rattache à chaque ligne actuelle la même ligne de la période précédente (clé identique, casse ignorée). */
export function attachPrevious(rows: (SearchTotals & { key: string })[], previous: (SearchTotals & { key: string })[]): SearchRow[] {
  const before = new Map(previous.map((r) => [r.key.toLowerCase(), r]));
  return rows.map((r) => {
    const p = before.get(r.key.toLowerCase());
    return { ...r, prev: p ? { clicks: p.clicks, impressions: p.impressions, ctr: p.ctr, position: p.position } : null };
  });
}

/** Adresse d'une page sans le domaine : « https://exemple.com/tarifs » → « /tarifs ». */
export function pagePath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}
