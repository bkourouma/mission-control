/**
 * Résolution des blocs « Positions » d'un rapport (relevés hebdomadaires `SeoRankCheck`), avec les requêtes et calculs des
 * écrans Positions (`rank-queries.ts`, `rank-metrics-core.ts`).
 *
 * Règles :
 *  - les relevés sont HEBDOMADAIRES (clé = lundi). La valeur d'une période est celle du dernier relevé dont le lundi est compris
 *    dans la période ; celle de la période précédente, le dernier relevé de cette période. Aucun relevé dans la période : pas de
 *    valeur (null), jamais celle d'une semaine antérieure ;
 *  - seuls les mots-clés relevés cette semaine-là comptent (comme la série hebdomadaire des écrans) ;
 *  - appareil et lieu : ceux que les écrans Positions retiennent par défaut (relevé le plus récent, pays du site). La dimension
 *    « Appareil » sépare mobile et ordinateur ;
 *  - position moyenne : un mot-clé non classé compte pour 100, comme dans les écrans (pour une ligne « mot-clé », la position
 *    elle-même, vide si non classé) ; visibilité : fraction 0..1 pondérée par le volume ; « mots-clés suivis » : mots-clés relevés
 *    la semaine retenue ; top 100 : mots-clés classés ;
 *  - « en hausse » : mots-clés mieux placés qu'à leur relevé précédent, y compris ceux qui entrent dans le top 100 ; « en baisse » :
 *    moins bien placés, y compris ceux qui en sortent. Les mots-clés sans relevé précédent ne comptent pas. Sans aucun relevé
 *    précédent, ces deux mesures sont inconnues (null) ;
 *  - dimension « date » : une semaine (lundi) ; les semaines sans relevé valent null.
 *
 * Les fonctions exportées en fin de section « Moteur » servent aussi à la résolution des concurrents (`competitors.ts`).
 */
import { formatDayFr, shiftDays } from "@/lib/seo/period";
import { ctrAt, type CtrFn } from "@/lib/seo/rank-ctr";
import { ctrOfDataset } from "@/lib/seo/rank-metrics";
import { hasStraddlingComparison, RANK_METHOD_WARNING, straddlesRankBreak } from "@/lib/seo/rank-method";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import { loadEstimatedRankDataset, loadRankContext } from "@/lib/seo/rank-queries";
import { buildIndex, computeIndicators, isExcludedRankPoint, moveOf, normalizeUrl, pathKey, selectLatest, toIndicatorInputs, type RankIndex, type Selected } from "@/lib/seo/rank-metrics-core";
import type { RankContext, RankDataset } from "@/lib/seo/rank-metrics-types";
import type { RankDevice } from "@/lib/seo/rank-types";
import type { ResolvedPeriod } from "@/lib/seo/types";
import { dataBlockTitle, periodLength, type BarBlock, type DataBlock, type DonutBlock, type LineBlock, type MetricBlock, type ReportPeriod, type TableBlock } from "../types";
import { blockPeriods, changeOf, columnFor, dimensionFor, emptyDataBlock, noDataNote, sortRows, topWithOthers } from "./helpers";
import type { ResolveContext, ResolvedBar, ResolvedDataBlock, ResolvedDonut, ResolvedLine, ResolvedMetric, ResolvedSeriesPoint, ResolvedTable } from "./types";

const SOURCE_LABEL = "Positions";
export const NO_WEEKLY_READING_NOTE = "Les positions sont relevées chaque semaine : aucun relevé ne tombe dans cette période.";
export const NO_KEYWORD_NOTE = "Aucun mot-clé n'est suivi pour ce site.";
const DEVICE_LABELS: Record<RankDevice, string> = { mobile: "Mobile", desktop: "Ordinateur" };

// ─────────────────────────────────────────────────────────────
// Moteur : chargement des relevés et outils de semaines
// ─────────────────────────────────────────────────────────────

/** Relevés d'un site pour un appareil, indexés par mot-clé et semaine. */
export interface RankSource {
  /** Contexte des écrans Positions, réglé sur l'appareil et la fenêtre de lecture. */
  rctx: RankContext;
  device: RankDevice;
  ds: RankDataset;
  idx: RankIndex;
  /** Courbe de taux de clic des écrans Positions (calibrée du site si elle existe, sinon standard). */
  ctr: CtrFn;
}

export type RankSourceResult = { ok: true; source: RankSource } | { ok: false; note: string };

/**
 * Charge les relevés utiles aux périodes données. `device` absent : l'appareil par défaut des écrans Positions. La fenêtre de
 * lecture démarre deux semaines avant la plus ancienne période, pour connaître le relevé précédent de chaque mot-clé.
 */
export async function loadRankSource(siteId: string, now: Date, periods: Array<ReportPeriod | null>, device?: RankDevice): Promise<RankSourceResult> {
  const base = await loadRankContext(siteId, {}, now);
  if (!base) return { ok: false, note: noDataNote(SOURCE_LABEL) };
  if (base.empty === "no-keywords") return { ok: false, note: NO_KEYWORD_NOTE };
  if (base.empty !== null && device === undefined) return { ok: false, note: noDataNote(SOURCE_LABEL) };
  const wanted = periods.filter((p): p is ReportPeriod => p !== null);
  const start = wanted.map((p) => p.start).sort()[0];
  const end = wanted.map((p) => p.end).sort().at(-1) ?? start;
  const current = wanted[0];
  const window: ResolvedPeriod = {
    key: "28d",
    current: { from: start, to: end },
    previous: { from: shiftDays(start, -14), to: shiftDays(start, -1) },
    days: periodLength(current),
    compare: true,
  };
  const chosen = device ?? base.settings.device;
  const rctx: RankContext = { ...base, settings: { ...base.settings, device: chosen, period: window } };
  // Même jeu de données que les écrans Positions : courbe calibrée du site et demande d'après les impressions.
  const ds = await loadEstimatedRankDataset(rctx);
  return { ok: true, source: { rctx, device: chosen, ds, idx: buildIndex(ds), ctr: ctrOfDataset(ds) } };
}

/** Dernière semaine (lundi) de relevé comprise dans la période ; null si aucune. */
export function lastWeekIn(weeks: readonly string[], period: ReportPeriod): string | null {
  let best: string | null = null;
  for (const w of weeks) if (w >= period.start && w <= period.end && (best === null || w > best)) best = w;
  return best;
}

/** Lundis compris dans la période, croissant. */
export function mondaysIn(period: ReportPeriod): string[] {
  const out: string[] = [];
  const end = Date.parse(`${period.end}T00:00:00Z`);
  for (let t = Date.parse(`${period.start}T00:00:00Z`); t <= end; t += 86_400_000) {
    if (new Date(t).getUTCDay() === 1) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Relevés de la semaine donnée (un par mot-clé relevé cette semaine-là), avec le relevé précédent de chacun. */
export function readingsAt(idx: RankIndex, week: string): Selected[] {
  return selectLatest(idx, week, week);
}

/** « 1 non mesuré, exclu du calcul. » pour les relevés d'une semaine ; null quand rien n'est exclu. */
export function excludedNote(sel: readonly Selected[]): string | null {
  const label = excludedLabel(sel.filter((s) => isExcludedRankPoint(s.point)).length);
  return label ? `${label}.` : null;
}

/** Mesures qui comparent chaque mot-clé à son relevé précédent. */
const isMoveMeasure = (measure: string): boolean => measure === "improved" || measure === "declined";

/** Vrai si un mot-clé est comparé à un relevé d'avant la rupture de méthode. */
const movesStraddle = (sel: readonly Selected[]): boolean => hasStraddlingComparison(sel.map((s) => [s.previous?.weekStart, s.point.weekStart] as const));

/** Vrai si les semaines affichées (dans n'importe quel ordre) vont d'avant la rupture à après. */
const weeksStraddle = (weeks: readonly string[]): boolean => {
  const sorted = [...weeks].sort();
  return straddlesRankBreak(sorted[0], sorted.at(-1));
};

/** Les mesures du contrat pour un ensemble de relevés d'une même semaine ; tout à null sans relevé. */
export type RankValues = Record<"avg_position" | "keywords_tracked" | "top3" | "top10" | "top100" | "visibility" | "improved" | "declined", number | null>;

const NO_VALUES: RankValues = { avg_position: null, keywords_tracked: null, top3: null, top10: null, top100: null, visibility: null, improved: null, declined: null };

export function rankValues(sel: readonly Selected[], ctr: CtrFn = ctrAt): RankValues {
  if (sel.length === 0) return { ...NO_VALUES };
  const ind = computeIndicators(toIndicatorInputs(sel), ctr);
  // Aucun mot-clé mesuré cette semaine : valeurs absentes, jamais des zéros (la note dit combien sont exclus).
  if (ind.checked === 0) return { ...NO_VALUES };
  const hasPrevious = sel.some((s) => s.previous !== null);
  let improved = 0;
  let declined = 0;
  for (const s of sel) {
    const kind = moveOf(s).kind;
    if (kind === "up" || kind === "entered") improved++;
    else if (kind === "down" || kind === "left") declined++;
  }
  return {
    avg_position: ind.averagePosition,
    keywords_tracked: ind.checked,
    top3: ind.top3,
    top10: ind.top10,
    top100: ind.ranked,
    visibility: ind.visibilityPct === null ? null : Math.round(ind.visibilityPct * 10) / 1000,
    improved: hasPrevious ? improved : null,
    declined: hasPrevious ? declined : null,
  };
}

/** Valeurs d'une ligne « mot-clé » : sa position elle-même (vide si non classé). */
export function keywordValues(s: Selected, ctr: CtrFn = ctrAt): RankValues {
  const values = rankValues([s], ctr);
  return { ...values, avg_position: s.point.position };
}

/** Pages (adresse normalisée) des mots-clés classés, avec leurs relevés. */
export function groupByLandingPage(sel: readonly Selected[]): Array<{ label: string; items: Selected[] }> {
  const groups = new Map<string, { label: string; items: Selected[] }>();
  for (const s of sel) {
    if (s.point.position === null || !s.point.url) continue;
    const key = normalizeUrl(s.point.url);
    if (key === null) continue;
    const g = groups.get(key);
    if (g) g.items.push(s);
    else groups.set(key, { label: pathKey(s.point.url) ?? s.point.url, items: [s] });
  }
  return [...groups.values()];
}

export type GroupRow = { label: string; values: Record<string, number | null> };

/**
 * Tableau, barres ou anneau à partir de lignes déjà calculées (valeurs par identifiant de mesure). Les tableaux sont triés
 * puis limités, les barres gardent les plus grandes valeurs, l'anneau regroupe le reste en « Autres ».
 */
export function assembleGrouped(block: TableBlock | BarBlock | DonutBlock, ctx: Pick<ResolveContext, "period">, rows: GroupRow[], note: string | null, source: DataBlock["source"]): ResolvedDataBlock {
  const { current } = blockPeriods(block, ctx);
  const base = { id: block.id, title: dataBlockTitle(block), source, period: current, previousPeriod: null, note };
  const dimension = dimensionFor(source, block.dimension);
  if (block.type === "table") {
    const sortKey = block.sortBy ?? block.measures[0];
    const sortIndex = Math.max(0, block.measures.indexOf(sortKey));
    const sorted = sortRows(
      rows.map((r) => ({ label: r.label, values: block.measures.map((m) => r.values[m] ?? null) })),
      sortIndex,
      block.sortDir,
    ).slice(0, block.limit);
    const table: ResolvedTable = { ...base, type: "table", dimension, columns: block.measures.map((m) => columnFor(source, m)), rows: sorted };
    return table;
  }
  const measure = block.measure;
  const items = rows.flatMap((r) => {
    const v = r.values[measure];
    return v !== null && v !== undefined && Number.isFinite(v) ? [{ label: r.label, value: v }] : [];
  });
  if (block.type === "bar") {
    const bar: ResolvedBar = {
      ...base,
      type: "bar",
      column: columnFor(source, measure),
      dimension,
      items: items.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "fr")).slice(0, block.limit),
    };
    return bar;
  }
  const positive = items.filter((i) => i.value > 0);
  const donut: ResolvedDonut = {
    ...base,
    type: "donut",
    column: columnFor(source, measure),
    dimension,
    items: topWithOthers(positive, block.limit),
    total: positive.reduce((sum, i) => sum + i.value, 0),
  };
  return donut;
}

/** Aligne la période précédente sur la courante : même nombre de points, dates décalées d'une période si la série précédente est plus courte. */
export function alignPrevious(currentWeeks: readonly string[], previousWeeks: readonly string[], periodDays: number): string[] {
  return currentWeeks.map((w, i) => previousWeeks[i] ?? shiftDays(w, -periodDays));
}

// ─────────────────────────────────────────────────────────────
// Résolution
// ─────────────────────────────────────────────────────────────

const weekLabel = (week: string): string => `Semaine du ${formatDayFr(week)}`;

const valueOf = (values: RankValues, measure: string): number | null => (measure in values ? values[measure as keyof RankValues] : null);

async function resolveMetric(block: MetricBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  const loaded = await loadRankSource(ctx.siteId, ctx.now, [current, previous]);
  if (!loaded.ok) return emptyDataBlock(block, ctx, loaded.note);
  const { idx, ctr } = loaded.source;
  const week = lastWeekIn(idx.weeks, current);
  if (week === null) return emptyDataBlock(block, ctx, NO_WEEKLY_READING_NOTE);
  const value = valueOf(rankValues(readingsAt(idx, week), ctr), block.measure);
  const prevWeek = previous ? lastWeekIn(idx.weeks, previous) : null;
  const prev = prevWeek ? valueOf(rankValues(readingsAt(idx, prevWeek), ctr), block.measure) : null;
  const column = columnFor("ranks", block.measure);
  const straddles =
    (value !== null && prev !== null && straddlesRankBreak(prevWeek, week)) ||
    (isMoveMeasure(block.measure) && (movesStraddle(readingsAt(idx, week)) || (prevWeek !== null && movesStraddle(readingsAt(idx, prevWeek)))));
  const result: ResolvedMetric = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "ranks",
    period: current,
    previousPeriod: previous,
    type: "metric",
    column,
    value,
    previous: prev,
    change: changeOf(value, prev, column.lowerIsBetter),
    note: [`Relevé de la semaine du ${formatDayFr(week)}.`, excludedNote(readingsAt(idx, week)), previous && prevWeek === null ? "Aucun relevé sur la période de comparaison." : null, straddles ? RANK_METHOD_WARNING : null].filter(Boolean).join(" "),
  };
  return result;
}

async function resolveLine(block: LineBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  const loaded = await loadRankSource(ctx.siteId, ctx.now, [current, previous]);
  if (!loaded.ok) return emptyDataBlock(block, ctx, loaded.note);
  const { idx, ctr } = loaded.source;
  const weeks = mondaysIn(current);
  const prevWeeks = previous ? alignPrevious(weeks, mondaysIn(previous), periodLength(current)) : null;
  const valuesAt = (week: string): RankValues => (idx.weeks.includes(week) ? rankValues(readingsAt(idx, week), ctr) : { ...NO_VALUES });
  const cache = new Map<string, RankValues>();
  const cached = (week: string): RankValues => {
    const hit = cache.get(week);
    if (hit) return hit;
    const v = valuesAt(week);
    cache.set(week, v);
    return v;
  };
  const pointsFor = (list: readonly string[], measure: string): ResolvedSeriesPoint[] => list.map((date) => ({ date, value: valueOf(cached(date), measure) }));
  const series: ResolvedLine["series"] = block.measures.map((m) => ({
    column: columnFor("ranks", m),
    points: pointsFor(weeks, m),
    previousPoints: prevWeeks ? pointsFor(prevWeeks, m) : null,
  }));
  if (!series.some((s) => s.points.some((p) => p.value !== null))) return emptyDataBlock(block, ctx, NO_WEEKLY_READING_NOTE);
  const latest = lastWeekIn(idx.weeks, current);
  const drawn = [...weeks, ...(prevWeeks ?? [])].filter((w) => block.measures.some((m) => valueOf(cached(w), m) !== null));
  const straddles = weeksStraddle(drawn) || (block.measures.some(isMoveMeasure) && drawn.some((w) => movesStraddle(readingsAt(idx, w))));
  return { id: block.id, title: dataBlockTitle(block), source: "ranks", period: current, previousPeriod: previous, type: "line", series, note: ["Une valeur par semaine (relevés hebdomadaires).", latest ? excludedNote(readingsAt(idx, latest)) : null, straddles ? RANK_METHOD_WARNING : null].filter(Boolean).join(" ") };
}

async function groupedRows(block: TableBlock | BarBlock | DonutBlock, ctx: ResolveContext, current: ReportPeriod): Promise<{ rows: GroupRow[]; note: string | null } | { empty: string }> {
  const loaded = await loadRankSource(ctx.siteId, ctx.now, [current]);
  if (!loaded.ok) return { empty: loaded.note };
  const { source } = loaded;
  const { idx, ctr } = source;
  // Tableau, barres ou anneau : une variation n'existe que pour « en hausse » / « en baisse » (ou d'une semaine à l'autre).
  const movesShown = (block.type === "table" ? block.measures : [block.measure]).some(isMoveMeasure);
  const withWarning = (note: string | null, straddles: boolean): string | null => (straddles ? [note, RANK_METHOD_WARNING].filter(Boolean).join(" ") : note);
  if (block.dimension === "date") {
    const weeks = idx.weeks.filter((w) => w >= current.start && w <= current.end);
    const rows = weeks
      .map((w) => ({ label: weekLabel(w), values: { ...rankValues(readingsAt(idx, w), ctr) } as Record<string, number | null> }));
    return rows.length === 0 ? { empty: NO_WEEKLY_READING_NOTE } : { rows, note: withWarning(null, weeksStraddle(weeks) || (movesShown && weeks.some((w) => movesStraddle(readingsAt(idx, w))))) };
  }
  if (block.dimension === "device") {
    const rows: GroupRow[] = [];
    let straddles = false;
    for (const device of source.rctx.options.devicesWithData) {
      const other = device === source.device ? loaded : await loadRankSource(ctx.siteId, ctx.now, [current], device);
      if (!other.ok) continue;
      const w = lastWeekIn(other.source.idx.weeks, current);
      if (w === null) continue;
      straddles ||= movesShown && movesStraddle(readingsAt(other.source.idx, w));
      rows.push({ label: DEVICE_LABELS[device], values: { ...rankValues(readingsAt(other.source.idx, w), other.source.ctr) } as Record<string, number | null> });
    }
    return rows.length === 0 ? { empty: NO_WEEKLY_READING_NOTE } : { rows, note: withWarning(null, straddles) };
  }
  const week = lastWeekIn(idx.weeks, current);
  if (week === null) return { empty: NO_WEEKLY_READING_NOTE };
  const sel = readingsAt(idx, week);
  const note = [`Relevé de la semaine du ${formatDayFr(week)}.`, excludedNote(sel), movesShown && movesStraddle(sel) ? RANK_METHOD_WARNING : null].filter(Boolean).join(" ");
  if (block.dimension === "keyword") {
    return { rows: sel.map((s) => ({ label: s.keyword.query, values: { ...keywordValues(s, ctr) } as Record<string, number | null> })), note };
  }
  if (block.dimension === "page") {
    const rows = groupByLandingPage(sel).map((g) => ({ label: g.label, values: { ...rankValues(g.items, ctr) } as Record<string, number | null> }));
    return { rows, note: `${note} Seuls les mots-clés classés, avec une page, sont comptés.` };
  }
  return { empty: "Cette dimension n'existe pas pour les positions." };
}

async function resolveGrouped(block: TableBlock | BarBlock | DonutBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (block.type !== "table" && block.dimension === "date") {
    return emptyDataBlock(block, ctx, block.type === "bar" ? "Pour une évolution dans le temps, utilisez une courbe." : "Un anneau répartit entre des catégories, pas entre des dates.");
  }
  const { current } = blockPeriods(block, ctx);
  const data = await groupedRows(block, ctx, current);
  if ("empty" in data) return emptyDataBlock(block, ctx, data.empty);
  const resolved = assembleGrouped(block, ctx, data.rows, data.note, "ranks");
  const hasRows = resolved.type === "table" ? resolved.rows.length > 0 : resolved.type === "bar" || resolved.type === "donut" ? resolved.items.length > 0 : true;
  return hasRows ? resolved : emptyDataBlock(block, ctx, noDataNote(SOURCE_LABEL));
}

/** Résout un bloc de données dont la source est « Positions ». */
export async function resolveRanksBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  switch (block.type) {
    case "metric":
      return resolveMetric(block, ctx);
    case "line":
      return resolveLine(block, ctx);
    case "table":
    case "bar":
    case "donut":
      return resolveGrouped(block, ctx);
  }
}
