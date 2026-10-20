/**
 * Périodes du module SEO — logique PURE (aucun accès au fuseau de la machine).
 *
 * Toute l'arithmétique de dates se fait en UTC sur des textes AAAA-MM-JJ. Le seul endroit qui dépend d'un fuseau est
 * `todayIso`, et le fuseau y est un paramètre explicite.
 * L'état du sélecteur vit dans l'URL : `?periode=28d&comparer=1`. Les valeurs par défaut sont OMISES de l'URL
 * (voir `withPeriodParams`) : une page et son sélecteur doivent donc utiliser les mêmes valeurs par défaut.
 */
import type { DateRange, IsoDate, MetricDelta, PeriodKey, ResolvedPeriod } from "@/lib/seo/types";
import { PERIOD_KEYS } from "@/lib/seo/types";

export const PERIOD_PARAM = "periode";
export const COMPARE_PARAM = "comparer";
export const DEFAULT_PERIOD: PeriodKey = "28d";
export const DEFAULT_COMPARE = true;

/** Retard des données Search Console : la dernière journée complète est celle d'avant-hier. */
export const GSC_LAG_DAYS = 2;

/** Nombre de mois d'historique supposés pour « Tout » quand on ne connaît pas la première date. */
export const DEFAULT_ALL_MONTHS = 16;

export const PERIOD_LABELS: Record<PeriodKey, string> = {
  "7d": "7 j",
  "28d": "28 j",
  "3m": "3 mois",
  "12m": "12 mois",
  all: "Tout",
};

export interface PeriodState {
  key: PeriodKey;
  compare: boolean;
}

export interface PeriodDefaults {
  key?: PeriodKey;
  compare?: boolean;
}

const DAY_MS = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// ── Dates (UTC) ──────────────────────────────────────────────

/** Vrai si le texte est un jour AAAA-MM-JJ qui existe réellement au calendrier (le 2026-02-30 est refusé). */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string") return false;
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toISOString().slice(0, 10) === value;
}

function toMs(date: IsoDate): number {
  if (!isIsoDate(date)) throw new RangeError(`Date invalide : « ${String(date)} » (attendu AAAA-MM-JJ).`);
  return Date.parse(`${date}T00:00:00Z`);
}

const fromMs = (ms: number): IsoDate => new Date(ms).toISOString().slice(0, 10);

/** Ajoute (ou retire, si négatif) `n` jours. */
export function shiftDays(date: IsoDate, n: number): IsoDate {
  return fromMs(toMs(date) + n * DAY_MS);
}

/** Ajoute `n` mois calendaires ; le jour est ramené à la fin du mois si besoin (31 mars − 1 mois = 28/29 février). */
export function shiftMonths(date: IsoDate, n: number): IsoDate {
  const d = new Date(toMs(date));
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

/**
 * Nombre de jours entre deux dates. `inclusive` (défaut : vrai) compte les deux bornes :
 * du 1er au 7 → 7. Avec `inclusive: false` c'est l'écart : du 1er au 7 → 6. Négatif si `to` précède `from`.
 */
export function daysBetween(from: IsoDate, to: IsoDate, inclusive = true): number {
  const diff = Math.round((toMs(to) - toMs(from)) / DAY_MS);
  return inclusive ? diff + 1 : diff;
}

/** Tous les jours de l'intervalle, bornes incluses (liste vide si `from` > `to`). */
export function eachDay(range: DateRange): IsoDate[] {
  const out: IsoDate[] = [];
  const end = toMs(range.to);
  for (let ms = toMs(range.from); ms <= end; ms += DAY_MS) out.push(fromMs(ms));
  return out;
}

/** Ramène `range` dans `bounds` ; renvoie null si les deux intervalles ne se recoupent pas. */
export function clampRange(range: DateRange, bounds: DateRange): DateRange | null {
  const from = range.from < bounds.from ? bounds.from : range.from;
  const to = range.to > bounds.to ? bounds.to : range.to;
  return from > to ? null : { from, to };
}

/** Jour courant dans un fuseau IANA (défaut Europe/Paris). Pour Google : passer « America/Los_Angeles ». */
export function todayIso(now: Date = new Date(), timeZone = "Europe/Paris"): IsoDate {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// ── Lecture / écriture des paramètres d'URL ──────────────────

type SearchInput = URLSearchParams | Record<string, string | string[] | undefined>;

function readParam(search: SearchInput, name: string): string | undefined {
  if (search instanceof URLSearchParams) return search.get(name) ?? undefined;
  const v = search[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Lit `?periode=…&comparer=…`. Toute valeur inconnue ou absente retombe sur le défaut. */
export function parsePeriodParams(search: SearchInput, defaults: PeriodDefaults = {}): PeriodState {
  const defKey = defaults.key ?? DEFAULT_PERIOD;
  const defCompare = defaults.compare ?? DEFAULT_COMPARE;
  const rawKey = readParam(search, PERIOD_PARAM);
  const key = (PERIOD_KEYS as readonly string[]).includes(rawKey ?? "") ? (rawKey as PeriodKey) : defKey;
  const rawCompare = readParam(search, COMPARE_PARAM)?.trim().toLowerCase();
  const compare = rawCompare === "1" || rawCompare === "true" ? true : rawCompare === "0" || rawCompare === "false" ? false : defCompare;
  return { key, compare };
}

/**
 * Applique `state` à une copie de `base` (les autres paramètres sont conservés).
 * Choix : les valeurs égales au défaut sont RETIRÉES de l'URL (URL courtes et partageables) ;
 * `keepDefaults: true` les écrit toutes.
 */
export function withPeriodParams(
  base: URLSearchParams | string,
  state: PeriodState,
  defaults: PeriodDefaults = {},
  options: { keepDefaults?: boolean } = {},
): URLSearchParams {
  const params = new URLSearchParams(typeof base === "string" ? base : base.toString());
  const defKey = defaults.key ?? DEFAULT_PERIOD;
  const defCompare = defaults.compare ?? DEFAULT_COMPARE;
  if (options.keepDefaults || state.key !== defKey) params.set(PERIOD_PARAM, state.key);
  else params.delete(PERIOD_PARAM);
  if (options.keepDefaults || state.compare !== defCompare) params.set(COMPARE_PARAM, state.compare ? "1" : "0");
  else params.delete(COMPARE_PARAM);
  return params;
}

/** Paramètres de période seuls (sans autres paramètres) ; mêmes règles que `withPeriodParams`. */
export function buildPeriodParams(state: PeriodState, defaults: PeriodDefaults = {}, options: { keepDefaults?: boolean } = {}): URLSearchParams {
  return withPeriodParams("", state, defaults, options);
}

// ── Résolution ───────────────────────────────────────────────

export interface ResolvePeriodInput {
  key: PeriodKey;
  compare: boolean;
  /** Jour courant (voir `todayIso`). */
  today: IsoDate;
  /** Jours retirés à `today` pour obtenir la fin de période (défaut 0 ; Search Console : `GSC_LAG_DAYS`). */
  lagDays?: number;
  /** Première date connue, utilisée par « Tout » (défaut : 16 mois avant la fin). */
  earliest?: IsoDate;
}

/**
 * Résout une période en dates. `previous` = période de même durée qui précède immédiatement `current`
 * (null si la comparaison n'est pas demandée, ou pour « Tout »).
 * 3 mois / 12 mois : mois calendaires, de (fin − N mois + 1 jour) jusqu'à la fin, fins de mois ramenées au dernier jour valide.
 * « Tout » avec `earliest` postérieure à la fin : l'intervalle se réduit à la seule journée de fin.
 */
export function resolvePeriod(input: ResolvePeriodInput): ResolvedPeriod {
  const { key, compare, today, earliest } = input;
  const to = shiftDays(today, -(input.lagDays ?? 0));
  let from: IsoDate;
  switch (key) {
    case "7d":
      from = shiftDays(to, -6);
      break;
    case "28d":
      from = shiftDays(to, -27);
      break;
    case "3m":
      from = shiftDays(shiftMonths(to, -3), 1);
      break;
    case "12m":
      from = shiftDays(shiftMonths(to, -12), 1);
      break;
    case "all":
      from = earliest && isIsoDate(earliest) ? earliest : shiftMonths(to, -DEFAULT_ALL_MONTHS);
      if (from > to) from = to;
      break;
  }
  const days = daysBetween(from, to);
  const previous: DateRange | null =
    compare && key !== "all" ? { from: shiftDays(from, -days), to: shiftDays(from, -1) } : null;
  return { key, current: { from, to }, previous, days, compare };
}

/** Raccourci : lit les paramètres d'URL puis résout. */
export function resolvePeriodFromSearch(
  search: SearchInput,
  options: { today: IsoDate; lagDays?: number; earliest?: IsoDate; defaults?: PeriodDefaults },
): ResolvedPeriod {
  const state = parsePeriodParams(search, options.defaults);
  return resolvePeriod({ ...state, today: options.today, lagDays: options.lagDays, earliest: options.earliest });
}

// ── Affichage (français, UTC) ────────────────────────────────

const MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function parts(date: IsoDate): { y: number; m: number; d: number } {
  toMs(date);
  return { y: +date.slice(0, 4), m: +date.slice(5, 7), d: +date.slice(8, 10) };
}

/** « 12 oct. 2026 » (style « full », défaut) ou « 12 oct. » (style « short »). */
export function formatDayFr(date: IsoDate, style: "full" | "short" = "full"): string {
  const { y, m, d } = parts(date);
  const base = `${d} ${MONTHS_FR[m - 1]}`;
  return style === "short" ? base : `${base} ${y}`;
}

/** « 1 – 28 oct. 2026 », « 28 sept. – 12 oct. 2026 », « 28 déc. 2025 – 3 janv. 2026 », « 12 oct. 2026 » si un seul jour. */
export function formatRangeFr(range: DateRange): string {
  const a = parts(range.from);
  const b = parts(range.to);
  if (range.from === range.to) return formatDayFr(range.to);
  if (a.y !== b.y) return `${formatDayFr(range.from)} – ${formatDayFr(range.to)}`;
  if (a.m !== b.m) return `${formatDayFr(range.from, "short")} – ${formatDayFr(range.to)}`;
  return `${a.d} – ${formatDayFr(range.to)}`;
}

// ── Variation ────────────────────────────────────────────────

/** Valeur et variation relative ; `change` est null si la période précédente est absente ou nulle. */
export function computeDelta(current: number, previous: number | null | undefined): MetricDelta {
  if (previous == null || !Number.isFinite(previous)) return { current, previous: null, change: null };
  return { current, previous, change: previous === 0 ? null : (current - previous) / previous };
}
