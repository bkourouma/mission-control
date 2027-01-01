/**
 * Résolution des blocs « Concurrents » d'un rapport : compare le site aux concurrents suivis à partir des relevés hebdomadaires
 * (`SeoRankCheck`, positions des concurrents lues dans `results`). Mêmes règles de semaine, d'appareil et de lieu que les blocs
 * « Positions » (voir `ranks.ts`) : la valeur d'une période est celle du dernier relevé hebdomadaire de la période.
 *
 * Sens des mesures :
 *  - sans dimension (nombre, courbe) et pour la dimension « semaine », les mesures décrivent LE SITE face aux concurrents :
 *    part de voix du site (part des clics estimés parmi le site et les concurrents suivis, formule de `rank-share-of-voice.ts`),
 *    position moyenne du site (non classé = 100), nombre de mots-clés où au moins un concurrent suivi devance le site ;
 *  - dimension « domaine » : une ligne pour le site et une par concurrent suivi. Part de voix = part des clics estimés du domaine
 *    (la somme des lignes fait 100 %), position moyenne du domaine (absent = 100), mots-clés où CE concurrent devance le site
 *    (vide pour le site) ;
 *  - dimension « mot-clé » : part de voix du site, position du site (vide si non classé), et 1 si au moins un concurrent suivi
 *    devance le site sur ce mot-clé, sinon 0.
 *  - une semaine dont aucun relevé n'a de résultats détaillés (relevés repris de l'ancien système) n'a ni part de voix ni
 *    comparaison de positions : ces mesures valent null, jamais 100 % ni 0.
 *  - sans concurrent suivi, le bloc est vide avec une note.
 *  « Devance » : le concurrent est classé alors que le site ne l'est pas, ou à un meilleur rang.
 */
import { formatDayFr } from "@/lib/seo/period";
import type { CtrFn } from "@/lib/seo/rank-ctr";
import { hasStraddlingComparison, RANK_METHOD_WARNING, straddlesRankBreak } from "@/lib/seo/rank-method";
import { computeIndicators, isExcludedRankPoint, keywordWeights, round1, type Selected } from "@/lib/seo/rank-metrics-core";
import { loadCompetitorRanks } from "@/lib/seo/rank-queries";
import { shareOfVoicePct } from "@/lib/seo/rank-share-of-voice";
import { NOT_RANKED_POSITION } from "@/lib/seo/rank-types";
import { dataBlockTitle, periodLength, type BarBlock, type DataBlock, type DonutBlock, type LineBlock, type MetricBlock, type ReportPeriod, type TableBlock } from "../types";
import { blockPeriods, changeOf, columnFor, emptyDataBlock, noDataNote } from "./helpers";
import { alignPrevious, assembleGrouped, excludedNote, lastWeekIn, loadRankSource, mondaysIn, NO_WEEKLY_READING_NOTE, readingsAt, type GroupRow, type RankSource } from "./ranks";
import type { ResolveContext, ResolvedDataBlock, ResolvedLine, ResolvedMetric, ResolvedSeriesPoint } from "./types";

const SOURCE_LABEL = "Concurrents";
export const NO_COMPETITOR_NOTE = "Aucun concurrent n'est suivi pour ce site.";
const NO_DETAIL_NOTE = "Les positions des concurrents ne sont pas connues pour cette semaine (relevés sans résultats détaillés).";

interface CompRow {
  query: string;
  position: number | null;
  volume: number | null;
  /** Rang de chaque concurrent suivi (ordre de `domains`), null = absent. */
  ranks: Array<number | null>;
}

/** Les relevés d'une semaine avec la position de chaque concurrent suivi. */
interface CompWeek {
  rows: CompRow[];
  /** Au moins un relevé de la semaine a des résultats détaillés : sans cela, les concurrents sont inconnus. */
  known: boolean;
  /** Courbe de taux de clic des écrans Positions (calibrée du site si elle existe), la même pour le site et les concurrents. */
  ctr: CtrFn;
  /** « 1 non mesuré, exclu du calcul. » (absence du site non établie) ; null quand rien n'est exclu. */
  excluded: string | null;
}

type CompValues = Record<"share_of_voice" | "avg_position" | "keywords_ahead", number | null>;
const NO_VALUES: CompValues = { share_of_voice: null, avg_position: null, keywords_ahead: null };

/** Vrai si le concurrent est classé alors que le site ne l'est pas, ou à un meilleur rang. */
const isAhead = (site: number | null, competitor: number | null): boolean => competitor !== null && (site === null || competitor < site);

async function loadWeek(source: RankSource, week: string): Promise<CompWeek> {
  const all: Selected[] = readingsAt(source.idx, week);
  const sel = all.filter((s) => !isExcludedRankPoint(s.point));
  const domains = source.rctx.site.competitors.map((c) => c.domain);
  const ranks = await loadCompetitorRanks(source.rctx, sel.map((s) => s.keyword.id), [week]);
  const byKeyword = new Map(ranks.map((r) => [r.keywordId, r]));
  return {
    known: ranks.some((r) => r.hasResults),
    ctr: source.ctr,
    excluded: excludedNote(all),
    rows: sel.map((s) => ({
      query: s.keyword.query,
      position: s.point.position,
      volume: s.volume,
      ranks: domains.map((d) => byKeyword.get(s.keyword.id)?.ranks[d] ?? null),
    })),
  };
}

/** Vrai si les semaines qui portent une valeur (dans n'importe quel ordre) vont d'avant la rupture de méthode à après. */
function weeksStraddle(weeks: readonly string[]): boolean {
  const sorted = [...weeks].sort();
  return hasStraddlingComparison([[sorted[0], sorted.at(-1)]]);
}

/** Fraction (0..1, au dixième de point) à partir d'un pourcentage déjà arrondi. */
const fraction = (pct: number | null): number | null => (pct === null ? null : Math.round(pct * 10) / 1000);

const siteAverage = (rows: readonly CompRow[]): number | null => (rows.length === 0 ? null : computeIndicators(rows.map((r) => ({ position: r.position, volume: r.volume }))).averagePosition);

/** Mesures du SITE face aux concurrents pour une semaine. */
export function siteValues(week: CompWeek): CompValues {
  if (week.rows.length === 0) return { ...NO_VALUES };
  const share = week.known ? fraction(shareOfVoicePct(week.rows.map((r) => ({ position: r.position, volume: r.volume, competitorRanks: r.ranks })), week.ctr)) : null;
  return {
    share_of_voice: share,
    avg_position: siteAverage(week.rows),
    keywords_ahead: week.known ? week.rows.filter((r) => r.ranks.some((c) => isAhead(r.position, c))).length : null,
  };
}

/** Clics estimés du site (indice 0) et de chaque concurrent (indices suivants) pour un jeu de mots-clés. */
function estimatedClicks(rows: readonly CompRow[], ctr: CtrFn): number[] {
  const weights = keywordWeights(rows.map((r) => ({ position: r.position, volume: r.volume })));
  const totals = new Array<number>((rows[0]?.ranks.length ?? 0) + 1).fill(0);
  rows.forEach((r, i) => {
    totals[0] += weights[i] * ctr(r.position);
    r.ranks.forEach((rank, j) => {
      totals[j + 1] += weights[i] * ctr(rank);
    });
  });
  return totals;
}

const shareOf = (clicks: readonly number[], index: number): number | null => {
  const total = clicks.reduce((a, b) => a + b, 0);
  return total > 0 ? fraction(round1((clicks[index] / total) * 100)) : null;
};

/** Une ligne par domaine : le site, puis chaque concurrent suivi. */
function domainRows(week: CompWeek, siteLabel: string, domains: readonly string[]): GroupRow[] {
  if (week.rows.length === 0) return [];
  const clicks = estimatedClicks(week.rows, week.ctr);
  const average = (pick: (r: CompRow) => number | null) => Math.round((week.rows.reduce((sum, r) => sum + (pick(r) ?? NOT_RANKED_POSITION), 0) / week.rows.length) * 100) / 100;
  const rows: GroupRow[] = [
    { label: siteLabel, values: { share_of_voice: week.known ? shareOf(clicks, 0) : null, avg_position: siteAverage(week.rows), keywords_ahead: null } },
  ];
  domains.forEach((domain, j) => {
    rows.push({
      label: domain,
      values: {
        share_of_voice: week.known ? shareOf(clicks, j + 1) : null,
        avg_position: week.known ? average((r) => r.ranks[j]) : null,
        keywords_ahead: week.known ? week.rows.filter((r) => isAhead(r.position, r.ranks[j])).length : null,
      },
    });
  });
  return rows;
}

function keywordRows(week: CompWeek): GroupRow[] {
  return week.rows.map((r) => {
    const clicks = estimatedClicks([r], week.ctr);
    return {
      label: r.query,
      values: {
        share_of_voice: week.known ? shareOf(clicks, 0) : null,
        avg_position: r.position,
        keywords_ahead: week.known ? (r.ranks.some((c) => isAhead(r.position, c)) ? 1 : 0) : null,
      },
    };
  });
}

const valueOf = (values: CompValues, measure: string): number | null => (measure in values ? values[measure as keyof CompValues] : null);

async function resolveMetric(block: MetricBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  const loaded = await loadRankSource(ctx.siteId, ctx.now, [current, previous]);
  if (!loaded.ok) return emptyDataBlock(block, ctx, loaded.note);
  const source = loaded.source;
  if (source.rctx.site.competitors.length === 0) return emptyDataBlock(block, ctx, NO_COMPETITOR_NOTE);
  const week = lastWeekIn(source.idx.weeks, current);
  if (week === null) return emptyDataBlock(block, ctx, NO_WEEKLY_READING_NOTE);
  const data = await loadWeek(source, week);
  const value = valueOf(siteValues(data), block.measure);
  const prevWeek = previous ? lastWeekIn(source.idx.weeks, previous) : null;
  const prev = prevWeek ? valueOf(siteValues(await loadWeek(source, prevWeek)), block.measure) : null;
  const column = columnFor("competitors", block.measure);
  const straddles = value !== null && prev !== null && straddlesRankBreak(prevWeek, week);
  const result: ResolvedMetric = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "competitors",
    period: current,
    previousPeriod: previous,
    type: "metric",
    column,
    value,
    previous: prev,
    change: changeOf(value, prev, column.lowerIsBetter),
    note: [`Relevé de la semaine du ${formatDayFr(week)}.`, data.excluded, !data.known && block.measure !== "avg_position" ? NO_DETAIL_NOTE : null, previous && prevWeek === null ? "Aucun relevé sur la période de comparaison." : null, straddles ? RANK_METHOD_WARNING : null]
      .filter(Boolean)
      .join(" "),
  };
  return result;
}

async function resolveLine(block: LineBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  const loaded = await loadRankSource(ctx.siteId, ctx.now, [current, previous]);
  if (!loaded.ok) return emptyDataBlock(block, ctx, loaded.note);
  const source = loaded.source;
  if (source.rctx.site.competitors.length === 0) return emptyDataBlock(block, ctx, NO_COMPETITOR_NOTE);
  const weeks = mondaysIn(current);
  const prevWeeks = previous ? alignPrevious(weeks, mondaysIn(previous), periodLength(current)) : null;
  const cache = new Map<string, CompValues>();
  const valuesAt = async (week: string): Promise<CompValues> => {
    const hit = cache.get(week);
    if (hit) return hit;
    const v = source.idx.weeks.includes(week) ? siteValues(await loadWeek(source, week)) : { ...NO_VALUES };
    cache.set(week, v);
    return v;
  };
  const pointsFor = async (list: readonly string[], measure: string): Promise<ResolvedSeriesPoint[]> => {
    const out: ResolvedSeriesPoint[] = [];
    for (const date of list) out.push({ date, value: valueOf(await valuesAt(date), measure) });
    return out;
  };
  const series: ResolvedLine["series"] = [];
  for (const m of block.measures) {
    series.push({ column: columnFor("competitors", m), points: await pointsFor(weeks, m), previousPoints: prevWeeks ? await pointsFor(prevWeeks, m) : null });
  }
  if (!series.some((s) => s.points.some((p) => p.value !== null))) return emptyDataBlock(block, ctx, NO_WEEKLY_READING_NOTE);
  const drawn = series.flatMap((s) => [...s.points, ...(s.previousPoints ?? [])]).flatMap((p) => (p.value === null ? [] : [p.date]));
  const note = ["Une valeur par semaine (relevés hebdomadaires).", weeksStraddle(drawn) ? RANK_METHOD_WARNING : null].filter(Boolean).join(" ");
  return { id: block.id, title: dataBlockTitle(block), source: "competitors", period: current, previousPeriod: previous, type: "line", series, note };
}

async function groupedRows(block: TableBlock | BarBlock | DonutBlock, ctx: ResolveContext, current: ReportPeriod): Promise<{ rows: GroupRow[]; note: string | null } | { empty: string }> {
  const loaded = await loadRankSource(ctx.siteId, ctx.now, [current]);
  if (!loaded.ok) return { empty: loaded.note };
  const source = loaded.source;
  const domains = source.rctx.site.competitors.map((c) => c.domain);
  if (domains.length === 0) return { empty: NO_COMPETITOR_NOTE };
  if (block.dimension === "date") {
    const rows: GroupRow[] = [];
    const weeks = source.idx.weeks.filter((x) => x >= current.start && x <= current.end);
    for (const w of weeks) {
      rows.push({ label: `Semaine du ${formatDayFr(w)}`, values: { ...siteValues(await loadWeek(source, w)) } });
    }
    return rows.length === 0 ? { empty: NO_WEEKLY_READING_NOTE } : { rows, note: weeksStraddle(weeks) ? RANK_METHOD_WARNING : null };
  }
  const week = lastWeekIn(source.idx.weeks, current);
  if (week === null) return { empty: NO_WEEKLY_READING_NOTE };
  const data = await loadWeek(source, week);
  const note = [`Relevé de la semaine du ${formatDayFr(week)}.`, data.excluded, data.known ? null : NO_DETAIL_NOTE].filter(Boolean).join(" ");
  if (block.dimension === "domain") return { rows: domainRows(data, `${source.rctx.site.domain} (votre site)`, domains), note };
  if (block.dimension === "keyword") return { rows: keywordRows(data), note };
  return { empty: "Cette dimension n'existe pas pour les concurrents." };
}

async function resolveGrouped(block: TableBlock | BarBlock | DonutBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (block.type !== "table" && block.dimension === "date") {
    return emptyDataBlock(block, ctx, block.type === "bar" ? "Pour une évolution dans le temps, utilisez une courbe." : "Un anneau répartit entre des catégories, pas entre des dates.");
  }
  const { current } = blockPeriods(block, ctx);
  const data = await groupedRows(block, ctx, current);
  if ("empty" in data) return emptyDataBlock(block, ctx, data.empty);
  const resolved = assembleGrouped(block, ctx, data.rows, data.note, "competitors");
  const empty = (resolved.type === "table" && resolved.rows.length === 0) || ((resolved.type === "bar" || resolved.type === "donut") && resolved.items.length === 0);
  return empty ? emptyDataBlock(block, ctx, noDataNote(SOURCE_LABEL)) : resolved;
}

/** Résout un bloc de données dont la source est « Concurrents ». */
export async function resolveCompetitorsBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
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
