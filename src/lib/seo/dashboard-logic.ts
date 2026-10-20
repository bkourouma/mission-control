/**
 * Calculs PURS de la page « Projets » (aucun accès à la base) : agrégation des clics 28 j / 28 j précédents,
 * bloc de visibilité à partir des relevés, regroupement par dossier. La lecture de la base est dans `dashboard.ts`.
 */
import { shiftDays } from "@/lib/seo/period";
import type { ProjectCard, ProjectGroup, TrafficBlock, VisibilityBlock } from "@/lib/seo/dashboard-types";
import type { IsoDate } from "@/lib/seo/types";
import { visibility, weekOf } from "@/lib/serp";

/** Nombre de jours de la période de trafic (comparée aux mêmes jours juste avant). */
export const TRAFFIC_DAYS = 28;
/** Nombre de semaines de la courbe de visibilité. */
export const VISIBILITY_WEEKS = 12;

const round1 = (n: number) => Math.round(n * 10) / 10;

// ── Trafic ───────────────────────────────────────────────────

/** Une ligne Search Console « tous appareils » d'un jour. */
export interface ClickDay {
  date: IsoDate;
  clicks: number;
}

/** Période courante (28 jours finissant à `to`) et période précédente (les 28 jours d'avant). */
export function trafficRanges(to: IsoDate): { current: { from: IsoDate; to: IsoDate }; previous: { from: IsoDate; to: IsoDate } } {
  const from = shiftDays(to, -(TRAFFIC_DAYS - 1));
  return { current: { from, to }, previous: { from: shiftDays(from, -TRAFFIC_DAYS), to: shiftDays(from, -1) } };
}

/**
 * Bloc « Trafic organique » d'un site à partir de ses lignes GscDay (toute plage ; seules celles des deux périodes comptent).
 * `to` = dernier jour complet (avant-hier, Pacifique). Sans propriété : NO_PROPERTY ; sans aucune ligne sur les
 * deux périodes : NO_DATA ; période précédente vide : `previousClicks` et `change` à null.
 */
export function buildTrafficBlock(hasProperty: boolean, days: ClickDay[], to: IsoDate): TrafficBlock {
  if (!hasProperty) return { state: "NO_PROPERTY" };
  const { current, previous } = trafficRanges(to);
  const byDate = new Map<string, number>();
  for (const d of days) byDate.set(d.date, (byDate.get(d.date) ?? 0) + (Number.isFinite(d.clicks) ? d.clicks : 0));

  const sparkline: number[] = [];
  let clicks = 0;
  let currentRows = 0;
  for (let i = 0; i < TRAFFIC_DAYS; i++) {
    const v = byDate.get(shiftDays(current.from, i));
    if (v !== undefined) currentRows++;
    sparkline.push(v ?? 0);
    clicks += v ?? 0;
  }
  let previousClicks = 0;
  let previousRows = 0;
  for (let i = 0; i < TRAFFIC_DAYS; i++) {
    const v = byDate.get(shiftDays(previous.from, i));
    if (v !== undefined) {
      previousRows++;
      previousClicks += v;
    }
  }
  if (currentRows === 0 && previousRows === 0) return { state: "NO_DATA" };
  const prev = previousRows > 0 ? previousClicks : null;
  return { state: "OK", clicks, previousClicks: prev, change: prev !== null && prev > 0 ? (clicks - prev) / prev : null, sparkline };
}

// ── Visibilité ───────────────────────────────────────────────

/** Un relevé d'un mot-clé : position du site (null = absent de la 1re page) et date ISO. */
export interface KeywordCheck {
  checkedAt: string;
  ownPosition: number | null;
}

/** Un mot-clé objectif suivi, avec ses relevés (dans n'importe quel ordre). */
export interface TrackedKeyword {
  checks: KeywordCheck[];
}

const byCheckedAt = (a: KeywordCheck, b: KeywordCheck) => (a.checkedAt < b.checkedAt ? -1 : a.checkedAt > b.checkedAt ? 1 : 0);

/**
 * Bloc « Visibilité et positions » d'un site à partir de ses mots-clés suivis.
 * - part de visibilité : `visibility()` sur la dernière position de chaque mot-clé RELEVÉ (un mot-clé jamais relevé
 *   ne compte pas, comme sur l'écran Positions) ;
 * - écart : même calcul sur le relevé précédent, restreint aux mots-clés qui en ont un (comparaison à périmètre égal) ;
 * - courbe : une valeur par semaine (dernier relevé de la semaine par mot-clé), 12 semaines au plus, semaines avec relevé seulement.
 */
export function buildVisibilityBlock(keywords: TrackedKeyword[]): VisibilityBlock {
  if (keywords.length === 0) return { state: "NO_KEYWORDS" };
  const sorted = keywords.map((k) => [...k.checks].sort(byCheckedAt)).filter((c) => c.length > 0);
  if (sorted.length === 0) return { state: "NO_CHECK", tracked: keywords.length };

  const latest = sorted.map((c) => c[c.length - 1].ownPosition);
  const now = visibility(latest, sorted.length);

  const withPrevious = sorted.filter((c) => c.length >= 2);
  let change: number | null = null;
  if (withPrevious.length > 0) {
    const a = visibility(withPrevious.map((c) => c[c.length - 1].ownPosition), withPrevious.length);
    const b = visibility(withPrevious.map((c) => c[c.length - 2].ownPosition), withPrevious.length);
    change = round1(a - b);
  }

  const inTop = (max: number) => latest.filter((p) => p !== null && p >= 1 && p <= max).length;

  // Semaine → positions (une par mot-clé : son dernier relevé de la semaine).
  const weeks = new Map<string, (number | null)[]>();
  for (const checks of sorted) {
    const lastOfWeek = new Map<string, number | null>();
    for (const c of checks) lastOfWeek.set(weekOf(c.checkedAt), c.ownPosition); // trié : le dernier écrase
    for (const [week, pos] of lastOfWeek) {
      if (!weeks.has(week)) weeks.set(week, []);
      weeks.get(week)!.push(pos);
    }
  }
  const sparkline = [...weeks]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(-VISIBILITY_WEEKS)
    .map(([, positions]) => visibility(positions, positions.length));

  const lastCheckAt = sorted.reduce((max, c) => (c[c.length - 1].checkedAt > max ? c[c.length - 1].checkedAt : max), "");
  return { state: "OK", tracked: keywords.length, checked: sorted.length, visibility: now, change, top3: inTop(3), top10: inTop(10), sparkline, lastCheckAt };
}

// ── Regroupement par dossier ─────────────────────────────────

export const NO_FOLDER_NAME = "Sans dossier";

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "fr");

/**
 * Range les cartes par dossier : dossiers dans l'ordre de `position` (puis nom), « Sans dossier » en dernier,
 * dossiers vides omis, cartes triées par nom (collation française). Une carte dont le dossier est inconnu va dans « Sans dossier ».
 */
export function groupByFolder(cards: ProjectCard[], folders: { id: string; name: string; position: number }[]): ProjectGroup[] {
  const known = new Set(folders.map((f) => f.id));
  const groups: ProjectGroup[] = [...folders]
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, "fr"))
    .map((f) => ({ folderId: f.id, name: f.name, cards: cards.filter((c) => c.folderId === f.id).sort(byName) }));
  groups.push({ folderId: null, name: NO_FOLDER_NAME, cards: cards.filter((c) => !c.folderId || !known.has(c.folderId)).sort(byName) });
  return groups.filter((g) => g.cards.length > 0);
}
