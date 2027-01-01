/** Logique pure du graphique de tendance (aucun React, aucun DOM) : échelles, chemins SVG, repères, alignement. */

import { isIsoDate } from "@/lib/seo/period";

/** Pas d'axe « rond » (1, 2, 5 × 10ⁿ) pour viser ~`targetTicks` intervalles. */
export function niceStep(range: number, targetTicks = 4): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const raw = range / Math.max(1, targetTicks);
  const exp = 10 ** Math.floor(Math.log10(raw));
  const mant = raw / exp;
  const m = mant <= 1 ? 1 : mant <= 2 ? 2 : mant <= 5 ? 5 : 10;
  // toPrecision évite les artefacts flottants (0.30000000000000004).
  return Number((m * exp).toPrecision(12));
}

export interface AxisScale {
  min: number;
  max: number;
  step: number;
  ticks: number[];
}

/**
 * Échelle d'axe ronde englobant [min, max]. Plage nulle : on ouvre autour de la valeur.
 * `integer` : pas entier d'au moins 1 (comptes : jamais de graduation 0,5 ou 1,5).
 */
export function niceScale(min: number, max: number, targetTicks = 4, opts: { includeZero?: boolean; integer?: boolean } = {}): AxisScale {
  let lo = Number.isFinite(min) ? min : 0;
  let hi = Number.isFinite(max) ? max : 1;
  if (opts.includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (hi < lo) [lo, hi] = [hi, lo];
  if (hi === lo) {
    if (lo === 0) hi = 1;
    else {
      const pad = Math.abs(lo) * 0.1 || 1;
      lo -= pad;
      hi += pad;
    }
  }
  const step = opts.integer ? Math.max(1, niceStep(hi - lo, targetTicks)) : niceStep(hi - lo, targetTicks);
  const start = Math.floor(lo / step + 1e-9) * step;
  const end = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = start, i = 0; v <= end + step / 1e6 && i < 100; v += step, i++) ticks.push(Number(v.toPrecision(12)));
  return { min: ticks[0], max: ticks[ticks.length - 1], step, ticks };
}

export interface XY {
  x: number;
  y: number | null;
}

const valid = (p: XY): p is { x: number; y: number } => p.y !== null && Number.isFinite(p.y) && Number.isFinite(p.x);

/** Découpe en segments continus : une valeur manquante (null/NaN) crée un trou. */
export function segments(points: XY[]): Array<Array<{ x: number; y: number }>> {
  const out: Array<Array<{ x: number; y: number }>> = [];
  let cur: Array<{ x: number; y: number }> = [];
  for (const p of points) {
    if (valid(p)) cur.push(p);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Chemin SVG d'une courbe. Un trou (valeur manquante) recommence un segment « M » ;
 * un point isolé devient un segment de longueur nulle (visible avec un trait aux extrémités arrondies).
 */
export function linePath(points: XY[]): string {
  return segments(points)
    .map((s) => {
      const d = s.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
      return s.length === 1 ? `${d} L${s[0].x.toFixed(1)} ${s[0].y.toFixed(1)}` : d;
    })
    .join(" ");
}

/** Aire sous la courbe : un polygone par segment d'au moins deux points, fermé sur la ligne de base `baseY`. */
export function areaPath(points: XY[], baseY: number): string {
  return segments(points)
    .filter((s) => s.length > 1)
    .map((s) => {
      const body = s.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
      return `${body} L${s[s.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L${s[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`;
    })
    .join(" ");
}

/** Indices des repères de l'axe des dates : `count` repères également espacés, premier et dernier inclus. */
export function tickIndices(n: number, count: number): number[] {
  if (n <= 0) return [];
  if (n <= count) return Array.from({ length: n }, (_, i) => i);
  const c = Math.max(2, count);
  const set = new Set<number>();
  for (let i = 0; i < c; i++) set.add(Math.round((i * (n - 1)) / (c - 1)));
  return [...set];
}

/** Nombre de repères de dates adapté à la largeur disponible (≈ 72 px par libellé, entre 2 et 8). */
export function tickCountForWidth(width: number): number {
  return Math.max(2, Math.min(8, Math.floor(width / 72)));
}

/** Index du point le plus proche d'une abscisse pointeur (relative au bord gauche de la zone de tracé). */
export function nearestIndex(offsetX: number, innerWidth: number, n: number): number {
  if (n <= 1 || innerWidth <= 0) return 0;
  const ratio = offsetX / innerWidth;
  return Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1))));
}

/**
 * Aligne la période précédente sur la courante par rang : le i-ᵉ point précédent est comparé au i-ᵉ point courant.
 * Renvoie un tableau de la longueur de la période courante (null si absent).
 */
export function alignPrevious<T>(previous: T[] | undefined, currentLength: number): Array<T | null> {
  return Array.from({ length: currentLength }, (_, i) => previous?.[i] ?? null);
}

/** Extrêmes de plusieurs séries (valeurs manquantes ou invalides ignorées). null si aucune valeur. */
export function seriesExtent(series: Array<ReadonlyArray<number | null | undefined>>): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const s of series)
    for (const v of s) {
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  return min === Infinity ? null : { min, max };
}

/** Vrai si toutes les valeurs finies sont entières (au moins une) : série de comptes. */
export function allIntegers(values: Array<number | null | undefined>): boolean {
  let seen = false;
  for (const v of values) {
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    if (!Number.isInteger(v)) return false;
    seen = true;
  }
  return seen;
}

/** Repère de réalisation affiché sur une courbe (date AAAA-MM-JJ). */
export type ChartMarker = { date: string; label: string };

/** Repère placé sur un point de l'axe ; les repères d'un même point sont regroupés. */
export type PlacedMarker = { index: number; date: string; labels: string[] };

const DAY_MS = 86_400_000;
const dayNumber = (date: string): number | null => (isIsoDate(date) ? Date.parse(`${date}T00:00:00Z`) / DAY_MS : null);

/**
 * Index du point de l'axe (trié croissant) dont la date est la plus proche de `date` (écart en jours, UTC).
 * Égalité : la date la plus ancienne. −1 si la date est invalide, avant la première ou après la dernière date de l'axe.
 */
export function nearestDateIndex(dates: readonly string[], date: string): number {
  if (dates.length === 0) return -1;
  const target = dayNumber(date);
  const first = dayNumber(dates[0]);
  const last = dayNumber(dates[dates.length - 1]);
  if (target === null || first === null || last === null || target < first || target > last) return -1;
  let best = -1;
  let bestGap = Infinity;
  for (let i = 0; i < dates.length; i++) {
    const d = dayNumber(dates[i]);
    if (d === null) continue;
    const gap = Math.abs(d - target);
    if (gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * Index du point PRÉCÉDENT une date : le dernier point dont la date est ≤ à la sienne, à condition que l'écart soit d'au plus
 * `windowDays` jours (borne incluse). Sert aux courbes hebdomadaires, où un repère posé en milieu de semaine appartient à la
 * semaine commencée avant lui, y compris après le dernier point de l'axe. -1 si aucun point ne précède ou si l'écart est trop grand.
 */
function precedingDateIndex(dates: readonly string[], date: string, windowDays: number): number {
  const target = dayNumber(date);
  if (target === null) return -1;
  let best = -1;
  let bestDay = -Infinity;
  for (let i = 0; i < dates.length; i++) {
    const d = dayNumber(dates[i]);
    if (d !== null && d <= target && d >= bestDay) {
      best = i;
      bestDay = d;
    }
  }
  return best >= 0 && target - bestDay <= windowDays ? best : -1;
}

/**
 * Place les repères sur l'axe : un résultat par point, trié par index, libellés dans l'ordre d'entrée.
 * Sans option : chaque repère va au point le plus proche, et un repère hors de l'axe est ignoré.
 * Avec `snapWindowDays: N` (6 pour une courbe hebdomadaire) : un repère tombant dans les N jours qui suivent un point (écart ≤ N,
 * inclus) est rattaché à ce point précédent, même après le dernier point de l'axe ; sinon (écart > N) on retombe sur le point le
 * plus proche, et un repère antérieur au premier point est ignoré.
 */
export function placeMarkers(dates: readonly string[], markers: readonly ChartMarker[], options?: { snapWindowDays?: number }): PlacedMarker[] {
  const windowDays = options?.snapWindowDays;
  const snap = typeof windowDays === "number" && Number.isFinite(windowDays) && windowDays >= 0;
  const byIndex = new Map<number, PlacedMarker>();
  for (const m of markers) {
    let index = snap ? precedingDateIndex(dates, m.date, windowDays) : -1;
    if (index < 0) index = nearestDateIndex(dates, m.date);
    if (index < 0) continue;
    const found = byIndex.get(index);
    if (found) found.labels.push(m.label);
    else byIndex.set(index, { index, date: dates[index], labels: [m.label] });
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

/**
 * Marge gauche (px) d'un graphique pour que les graduations de l'axe (11 px, alignées à droite) ne soient jamais coupées.
 * Largeur estimée par caractère, volontairement large ; `min` garde l'aspect habituel des libellés courts.
 */
export function axisMargin(labels: readonly string[], min = 44): number {
  const charWidth = (c: string) => (/[\s.,:'’|!il]/.test(c) ? 3.5 : /[MW%]/.test(c) ? 10 : 6.5);
  const widest = labels.reduce((max, label) => Math.max(max, [...label].reduce((w, c) => w + charWidth(c), 0)), 0);
  // 8 px entre le texte et l'axe, 4 px de marge au bord.
  return Math.max(min, Math.ceil(widest) + 12);
}
