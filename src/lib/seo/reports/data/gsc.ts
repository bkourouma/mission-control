/**
 * Résolution des blocs « Search Console » d'un rapport : lit la base (via les requêtes existantes de `gsc-queries.ts`) et
 * renvoie des données prêtes à dessiner.
 *
 * Règles :
 *  - la période d'un rapport est déjà passée : on construit une période résolue SANS décalage Search Console ;
 *  - clics, impressions, CTR (fraction 0..1) et position moyenne pondérée par les impressions viennent des requêtes de
 *    l'écran Search Console (appareil ALL, portée du site, etc.) ;
 *  - une courbe a un point par jour. Un jour hors de la période importée (avant le premier ou après le dernier jour stocké)
 *    vaut null, jamais 0 ; à l'intérieur de la période importée, un jour sans ligne vaut 0 clic et 0 impression (aucune
 *    recherche ce jour-là), et null pour le CTR et la position ;
 *  - un tableau par requête, page ou pays ne contient pas les requêtes anonymisées par Google : la somme de ses lignes n'est
 *    donc pas le total du site, et le bloc le dit dans sa note ;
 *  - les tableaux, barres et anneaux sont lus sur les 1 000 premières lignes (classées par clics) quand le tri demandé n'est pas
 *    celui des clics décroissants.
 */
import { DEFAULT_DIMENSION_LIMIT, getGscDimension, getGscOverview, type GscDimension, type GscMetricKey } from "@/lib/seo/gsc-queries";
import { formatDayFr, formatRangeFr } from "@/lib/seo/period";
import { loadPageScopeRule } from "@/lib/seo/scope-filter";
import type { ResolvedPeriod } from "@/lib/seo/types";
import { dataBlockTitle, periodLength, type BarBlock, type DataBlock, type DonutBlock, type LineBlock, type MetricBlock, type ReportPeriod, type TableBlock } from "../types";
import { blockPeriods, changeOf, columnFor, daysOf, dimensionFor, emptyDataBlock, noDataNote, sortRows, topWithOthers } from "./helpers";
import type { ResolveContext, ResolvedBar, ResolvedDataBlock, ResolvedDonut, ResolvedLine, ResolvedMetric, ResolvedSeriesPoint, ResolvedTable } from "./types";

const SOURCE_LABEL = "Search Console";
const MEASURES = ["clicks", "impressions", "ctr", "position"] as const;
const isGscMeasure = (m: string): m is GscMetricKey => (MEASURES as readonly string[]).includes(m);
const isGscDimension = (d: string): d is GscDimension => d === "query" || d === "page" || d === "country" || d === "device";

const DEVICE_LABELS: Record<string, string> = { DESKTOP: "Ordinateur", MOBILE: "Mobile", TABLET: "Tablette" };
const ANONYMIZED_NOTE = "Les requêtes anonymisées par Google ne figurent pas dans ce tableau : la somme des lignes peut être inférieure au total du site.";

/** Période résolue pour les requêtes existantes : bornes du bloc, sans décalage. */
function resolvedPeriod(current: ReportPeriod, previous: ReportPeriod | null): ResolvedPeriod {
  return {
    key: "28d",
    current: { from: current.start, to: current.end },
    previous: previous ? { from: previous.start, to: previous.end } : null,
    days: periodLength(current),
    compare: previous !== null,
  };
}

/** Libellé d'une ligne selon la dimension (pays en majuscules, appareil en français). */
function labelOf(dimension: GscDimension, key: string): string {
  if (dimension === "country") return key.toUpperCase();
  if (dimension === "device") return DEVICE_LABELS[key] ?? key;
  return key;
}

/** Explication quand la période déborde ce qui est importé ; null si elle est entièrement couverte. */
function coverageNote(period: ReportPeriod, bounds: { earliest: string | null; latest: string | null }): string | null {
  if (bounds.earliest === null || bounds.latest === null) return null;
  if (period.start >= bounds.earliest && period.end <= bounds.latest) return null;
  return `Données ${SOURCE_LABEL} disponibles seulement du ${formatRangeFr({ from: bounds.earliest, to: bounds.latest })} : les chiffres portent sur les jours importés.`;
}

const joinNotes = (...notes: Array<string | null>): string | null => {
  const kept = notes.filter((n): n is string => n !== null);
  return kept.length > 0 ? kept.join(" ") : null;
};

type Sums = Record<GscMetricKey, number | null>;

/** Points d'une série journalière : null hors de la période importée. */
function pointsOf(range: ReportPeriod, source: Array<{ date: string; value: number | null }>, bounds: { earliest: string | null; latest: string | null }): ResolvedSeriesPoint[] {
  const byDate = new Map(source.map((p) => [p.date, p.value]));
  return daysOf(range).map((date) => {
    const inside = bounds.earliest !== null && bounds.latest !== null && date >= bounds.earliest && date <= bounds.latest;
    return { date, value: inside ? (byDate.get(date) ?? null) : null };
  });
}

async function resolveMetric(block: MetricBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!isGscMeasure(block.measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Search Console.");
  const { current, previous } = blockPeriods(block, ctx);
  const rule = await loadPageScopeRule(ctx.siteId);
  const overview = await getGscOverview(ctx.siteId, resolvedPeriod(current, previous), { scopeRule: rule });
  if (!overview.hasData) return emptyDataBlock(block, ctx, noDataNote(SOURCE_LABEL));
  const delta = overview.totals[block.measure];
  const column = columnFor("gsc", block.measure);
  const value = delta.current;
  const prev = previous ? delta.previous : null;
  const result: ResolvedMetric = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "gsc",
    period: current,
    previousPeriod: previous,
    type: "metric",
    column,
    value,
    previous: prev,
    change: changeOf(value, prev, column.lowerIsBetter),
    note: joinNotes(
      coverageNote(current, overview.bounds),
      previous && prev === null ? "Aucune donnée Search Console sur la période de comparaison." : null,
      overview.scopeRestricted ? "Les chiffres portent sur les pages de la portée du site, sans les requêtes anonymisées." : null,
    ),
  };
  return result;
}

async function resolveLine(block: LineBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!block.measures.every(isGscMeasure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Search Console.");
  const { current, previous } = blockPeriods(block, ctx);
  const rule = await loadPageScopeRule(ctx.siteId);
  const overview = await getGscOverview(ctx.siteId, resolvedPeriod(current, previous), { scopeRule: rule });
  if (!overview.hasData) return emptyDataBlock(block, ctx, noDataNote(SOURCE_LABEL));
  const series: ResolvedLine["series"] = block.measures.map((m) => {
    const s = overview.series[m as GscMetricKey];
    return {
      column: columnFor("gsc", m),
      points: pointsOf(current, s.points, overview.bounds),
      previousPoints: previous && s.previous ? pointsOf(previous, s.previous, overview.bounds) : null,
    };
  });
  return {
    id: block.id,
    title: dataBlockTitle(block),
    source: "gsc",
    period: current,
    previousPeriod: previous,
    type: "line",
    series,
    note: joinNotes(coverageNote(current, overview.bounds), overview.scopeRestricted ? "Les chiffres portent sur les pages de la portée du site, sans les requêtes anonymisées." : null),
  };
}

/** Lignes (libellé + 4 mesures) d'une dimension, avec indication de troncature et note éventuelle. */
async function dimensionRows(
  block: TableBlock | BarBlock | DonutBlock,
  ctx: ResolveContext,
  current: ReportPeriod,
  fetchLimit: number,
): Promise<{ rows: Array<{ label: string; sums: Sums }>; truncated: boolean; note: string | null; empty: boolean; emptyNote: string }> {
  const rule = await loadPageScopeRule(ctx.siteId);
  const period = resolvedPeriod(current, null);
  if (block.dimension === "date") {
    const overview = await getGscOverview(ctx.siteId, period, { scopeRule: rule });
    if (!overview.hasData) return { rows: [], truncated: false, note: null, empty: true, emptyNote: noDataNote(SOURCE_LABEL) };
    const points = Object.fromEntries(MEASURES.map((m) => [m, pointsOf(current, overview.series[m].points, overview.bounds)])) as Record<GscMetricKey, ResolvedSeriesPoint[]>;
    const rows = points.impressions.flatMap((p, i) => {
      const impressions = p.value;
      if (impressions === null || impressions <= 0) return [];
      return [{ label: formatDayFr(p.date), sums: { clicks: points.clicks[i].value, impressions, ctr: points.ctr[i].value, position: points.position[i].value } satisfies Sums }];
    });
    return { rows, truncated: false, note: coverageNote(current, overview.bounds), empty: rows.length === 0, emptyNote: noDataNote(SOURCE_LABEL) };
  }
  if (!isGscDimension(block.dimension)) return { rows: [], truncated: false, note: null, empty: true, emptyNote: "Cette dimension n'existe pas pour Search Console." };
  const dimension = block.dimension;
  const result = await getGscDimension(ctx.siteId, period, dimension, { limit: fetchLimit, scopeRule: rule });
  const rows = result.rows.map((r) => ({
    label: labelOf(dimension, r.key),
    sums: { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position } satisfies Sums,
  }));
  const note = joinNotes(dimension === "device" ? null : ANONYMIZED_NOTE, result.scopeRestricted ? "Les chiffres portent sur les pages de la portée du site." : null);
  return { rows, truncated: result.truncated, note, empty: rows.length === 0, emptyNote: noDataNote(SOURCE_LABEL) };
}

async function resolveTable(block: TableBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!block.measures.every(isGscMeasure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Search Console.");
  const { current } = blockPeriods(block, ctx);
  const sortKey = block.sortBy ?? block.measures[0];
  const sortIndex = Math.max(0, (block.measures as string[]).indexOf(sortKey));
  const byClicksDesc = sortKey === "clicks" && block.sortDir === "desc";
  const fetchLimit = byClicksDesc ? block.limit : DEFAULT_DIMENSION_LIMIT;
  const data = await dimensionRows(block, ctx, current, fetchLimit);
  if (data.empty) return emptyDataBlock(block, ctx, data.emptyNote);
  const rows = sortRows(
    data.rows.map((r) => ({ label: r.label, values: block.measures.map((m) => r.sums[m as GscMetricKey]) })),
    sortIndex,
    block.sortDir,
  ).slice(0, block.limit);
  const sortedOnPartial = !byClicksDesc && data.truncated;
  const result: ResolvedTable = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "gsc",
    period: current,
    previousPeriod: null,
    type: "table",
    dimension: dimensionFor("gsc", block.dimension),
    columns: block.measures.map((m) => columnFor("gsc", m)),
    rows,
    note: joinNotes(data.note, sortedOnPartial ? `Tri effectué sur les ${DEFAULT_DIMENSION_LIMIT.toLocaleString("fr-FR")} premières lignes, classées par clics.` : null),
  };
  return result;
}

async function resolveBar(block: BarBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!isGscMeasure(block.measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Search Console.");
  if (block.dimension === "date") return emptyDataBlock(block, ctx, "Pour une évolution dans le temps, utilisez une courbe.");
  const { current } = blockPeriods(block, ctx);
  const data = await dimensionRows(block, ctx, current, DEFAULT_DIMENSION_LIMIT);
  if (data.empty) return emptyDataBlock(block, ctx, data.emptyNote);
  const measure = block.measure;
  const items = data.rows
    .flatMap((r) => (r.sums[measure] !== null && Number.isFinite(r.sums[measure]) ? [{ label: r.label, value: r.sums[measure] as number }] : []))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "fr"))
    .slice(0, block.limit);
  const column = columnFor("gsc", measure);
  const result: ResolvedBar = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "gsc",
    period: current,
    previousPeriod: null,
    type: "bar",
    column,
    dimension: dimensionFor("gsc", block.dimension),
    items,
    note: joinNotes(data.note, data.truncated ? `Calcul sur les ${DEFAULT_DIMENSION_LIMIT.toLocaleString("fr-FR")} premières lignes, classées par clics.` : null),
  };
  return result;
}

async function resolveDonut(block: DonutBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!isGscMeasure(block.measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Search Console.");
  if (block.dimension === "date") return emptyDataBlock(block, ctx, "Un anneau répartit entre des catégories, pas entre des dates.");
  if (block.measure !== "clicks" && block.measure !== "impressions") return emptyDataBlock(block, ctx, "Un anneau ne répartit que des nombres (ni taux, ni position).");
  const { current } = blockPeriods(block, ctx);
  const data = await dimensionRows(block, ctx, current, DEFAULT_DIMENSION_LIMIT);
  if (data.empty) return emptyDataBlock(block, ctx, data.emptyNote);
  const measure = block.measure;
  const all = data.rows.map((r) => ({ label: r.label, value: r.sums[measure] ?? 0 })).filter((i) => i.value > 0);
  const total = all.reduce((sum, i) => sum + i.value, 0);
  if (total <= 0) return emptyDataBlock(block, ctx, noDataNote(SOURCE_LABEL));
  const column = columnFor("gsc", measure);
  const result: ResolvedDonut = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "gsc",
    period: current,
    previousPeriod: null,
    type: "donut",
    column,
    dimension: dimensionFor("gsc", block.dimension),
    items: topWithOthers(all, block.limit),
    total,
    note: joinNotes(data.note, data.truncated ? `Répartition calculée sur les ${DEFAULT_DIMENSION_LIMIT.toLocaleString("fr-FR")} premières lignes, classées par clics.` : null),
  };
  return result;
}

/** Résout un bloc de données dont la source est Search Console. */
export async function resolveGscBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  switch (block.type) {
    case "metric":
      return resolveMetric(block, ctx);
    case "line":
      return resolveLine(block, ctx);
    case "table":
      return resolveTable(block, ctx);
    case "bar":
      return resolveBar(block, ctx);
    case "donut":
      return resolveDonut(block, ctx);
  }
}
