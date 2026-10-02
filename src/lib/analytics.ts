/**
 * Statistiques de visites des sites web (Umami) — types partagés et calculs purs.
 * Aucun accès réseau ni variable d'environnement ici : le module est importable côté navigateur et testable tel quel.
 * Le client Umami (serveur) est dans `umami.ts`.
 */

export const RANGES = ["24h", "7d", "30d", "90d"] as const;
export type Range = (typeof RANGES)[number];
export const DEFAULT_RANGE: Range = "7d";

/** Valeur de `?range=` de l'adresse → période valide (la valeur par défaut si elle est absente ou inconnue). */
export function parseRange(value: string | string[] | undefined): Range {
  const v = Array.isArray(value) ? value[0] : value;
  return (RANGES as readonly string[]).includes(v ?? "") ? (v as Range) : DEFAULT_RANGE;
}

export const RANGE_LABEL: Record<Range, string> = { "24h": "24 heures", "7d": "7 jours", "30d": "30 jours", "90d": "90 jours" };
/** Après « sur » : « sur les 7 derniers jours ». */
export const RANGE_PHRASE: Record<Range, string> = { "24h": "les 24 dernières heures", "7d": "les 7 derniers jours", "30d": "les 30 derniers jours", "90d": "les 90 derniers jours" };

export type Unit = "hour" | "day";

export interface Span {
  startAt: number;
  endAt: number;
  /** Période précédente, de même durée, juste avant : sert à calculer l'évolution. */
  prevStartAt: number;
  prevEndAt: number;
  unit: Unit;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RANGE_MS: Record<Range, number> = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY };

/**
 * Période affichée, alignée sur des créneaux ENTIERS : « 7 jours » = les 6 jours précédents + aujourd'hui (depuis minuit, heure locale) ;
 * « 24 heures » = les 23 heures précédentes + l'heure en cours. Sans cela, le premier créneau serait tronqué (il ne compterait
 * que les visites arrivées après l'heure actuelle de ce jour-là) et la courbe démarrerait artificiellement près de zéro.
 * La période précédente a la MÊME durée et finit où la nôtre commence : l'évolution compare des durées égales.
 */
export function spanOf(range: Range, now: number, timeZone = "UTC"): Span {
  const unit: Unit = range === "24h" ? "hour" : "day";
  const startAt = unit === "hour" ? Math.floor(now / HOUR) * HOUR - 23 * HOUR : localMidnight(now, timeZone) - (RANGE_MS[range] / DAY - 1) * DAY;
  const length = now - startAt;
  return { startAt, endAt: now, prevStartAt: startAt - length, prevEndAt: startAt, unit };
}

/** Instant du dernier minuit du fuseau donné (décalages d'heure entière ; un changement d'heure en cours de période décale d'au plus 1 h le bord). */
function localMidnight(ms: number, timeZone: string): number {
  const localHourAsUtc = Date.parse(bucketKey(ms, "hour", timeZone));
  const offset = localHourAsUtc - Math.floor(ms / HOUR) * HOUR;
  return Date.parse(bucketKey(ms, "day", timeZone)) - offset;
}

export interface Totals {
  pageviews: number;
  visitors: number;
  visits: number;
  bounces: number;
  /** Durée cumulée des visites, en secondes. */
  totaltime: number;
}

export const EMPTY_TOTALS: Totals = { pageviews: 0, visitors: 0, visits: 0, bounces: 0, totaltime: 0 };

export interface SiteInfo {
  id: string;
  name: string;
  domain: string;
}

export interface OverviewItem extends SiteInfo {
  totals: Totals;
  previous: Totals;
  /** Visiteurs présents sur le site à l'instant (≈ 5 dernières minutes). */
  active: number;
}

export interface SeriesPoint {
  /** Début du créneau, ex. « 2026-10-01T00:00:00Z » (heure locale du serveur, affichée avec un « Z » par Umami). */
  x: string;
  pageviews: number;
  visitors: number;
}

export interface MetricRow {
  label: string;
  value: number;
}

export interface OverviewDto {
  configured: true;
  range: Range;
  sites: OverviewItem[];
  fetchedAt: string;
}

export interface DetailDto {
  configured: true;
  range: Range;
  unit: Unit;
  site: SiteInfo;
  totals: Totals;
  previous: Totals;
  active: number;
  series: SeriesPoint[];
  pages: MetricRow[];
  referrers: MetricRow[];
  countries: MetricRow[];
  devices: MetricRow[];
  browsers: MetricRow[];
  fetchedAt: string;
}

export interface NotConfiguredDto {
  configured: false;
}

/** Évolution en % par rapport à la période précédente. null = pas comparable (rien avant, quelque chose maintenant). */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 100);
}

/** Part des visites qui n'ont vu qu'une seule page, en % (null s'il n'y a pas de visite). */
export function bounceRate(t: Totals): number | null {
  return t.visits > 0 ? Math.round((t.bounces / t.visits) * 100) : null;
}

/** Durée moyenne d'une visite, en secondes (null si Umami n'a pas de durée à donner). */
export function avgDuration(t: Totals): number | null {
  return t.visits > 0 && t.totaltime > 0 ? Math.round(t.totaltime / t.visits) : null;
}

/** 95 → « 1 min 35 s », 42 → « 42 s ». */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s ? `${m} min ${s} s` : `${m} min`;
}

/** 1284 → « 1 284 » ; 12 940 → « 12,9 k » (compact au-delà de 10 000, pour les tuiles). */
export function formatCount(n: number): string {
  if (n >= 10_000) return `${(n / 1000).toFixed(1).replace(".", ",").replace(/,0$/, "")} k`;
  return new Intl.NumberFormat("fr-FR").format(n);
}

/**
 * Clé de créneau telle qu'Umami la fabrique : l'heure LOCALE (fuseau demandé) écrite avec un « Z ».
 * Jour : « 2026-10-01T00:00:00Z » ; heure : « 2026-10-01T21:00:00Z ».
 */
export function bucketKey(ms: number, unit: Unit, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hour = unit === "hour" ? get("hour") : "00";
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:00:00Z`;
}

/**
 * Umami ne renvoie que les créneaux qui ont des visites : on complète avec des zéros pour que le graphique
 * montre les jours creux (sinon une courbe « saute » les trous et trompe l'œil).
 */
export function mergeSeries(
  pageviews: { x: string; y: number }[],
  visitors: { x: string; y: number }[],
  span: Pick<Span, "startAt" | "endAt" | "unit">,
  timeZone: string,
): SeriesPoint[] {
  // On avance par pas d'une heure (ou de 6 h pour les jours) et on dédoublonne : robuste aux changements d'heure.
  const step = span.unit === "hour" ? HOUR : 6 * HOUR;
  const keys: string[] = [];
  const seen = new Set<string>();
  const push = (k: string) => {
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  };
  for (let t = span.startAt; t <= span.endAt; t += step) push(bucketKey(t, span.unit, timeZone));
  push(bucketKey(span.endAt, span.unit, timeZone));

  const pv = new Map(pageviews.map((p) => [p.x, p.y]));
  const vs = new Map(visitors.map((p) => [p.x, p.y]));
  // Créneau renvoyé par Umami mais absent de notre grille (décalage de fuseau inattendu) : on le garde plutôt que de perdre des données.
  for (const k of [...pv.keys(), ...vs.keys()]) push(k);
  keys.sort();
  return keys.map((x) => ({ x, pageviews: pv.get(x) ?? 0, visitors: vs.get(x) ?? 0 }));
}

const DEVICE_LABEL: Record<string, string> = { desktop: "Ordinateur", laptop: "Ordinateur portable", mobile: "Mobile", tablet: "Tablette" };

export function deviceLabel(raw: string): string {
  return DEVICE_LABEL[raw.toLowerCase()] ?? raw;
}

/** « ios-webview » → « Ios webview » ; « chrome » → « Chrome ». */
export function browserLabel(raw: string): string {
  const s = raw.replace(/[-_]/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : raw;
}

/** « FR » → « France » (noms de pays en français, via le navigateur / Node). */
export function countryLabel(code: string): string {
  try {
    return new Intl.DisplayNames(["fr"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}
