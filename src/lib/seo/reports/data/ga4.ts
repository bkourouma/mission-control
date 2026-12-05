/**
 * Résolution des blocs « Google Analytics 4 » d'un rapport : sessions et conversions organiques (table `Ga4DailyPage`).
 *
 * Règles :
 *  - le site doit avoir une propriété GA4 ET au moins une ligne importée, sinon le bloc est vide avec une note ;
 *  - la portée du site (sous-dossier, page) filtre les chemins d'arrivée, comme l'écran Trafic ;
 *  - une période qui dépasse le dernier jour GA4 connu (`latestGa4Day`) est décalée vers le passé (voir `./data-end.ts`) pour que les
 *    deux fenêtres comparées soient complètes ; collecte arrêtée depuis plus de 3 jours : période inchangée, comparaison retirée ;
 *  - une courbe a un point par jour : hors de la période importée (avant le premier jour ou après le dernier jour stocké) la
 *    valeur est null ; à l'intérieur, un jour sans ligne vaut 0 (GA4 n'écrit pas de ligne sans session) ;
 *  - la dimension « page » regroupe les chemins par clé normalisée (casse, paramètres, barre finale) et affiche la variante la
 *    plus fréquente ; les sessions sans page d'arrivée connue (« (not set) ») ne figurent pas dans les tableaux : la note le dit ;
 *  - les conversions sont arrondies au centième (GA4 peut renvoyer des décimales).
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { formatDayFr, formatRangeFr } from "@/lib/seo/period";
import { latestGa4Day } from "@/lib/seo/traffic";
import { landingPathScopeSql, loadPageScopeRule, type PageScopeRule } from "@/lib/seo/scope-filter";
import { isNotSetPage, normalizePageKey, pageDisplayPath } from "@/lib/seo/traffic-url";
import { dataBlockTitle, type BarBlock, type DataBlock, type DonutBlock, type LineBlock, type MetricBlock, type ReportPeriod, type TableBlock } from "../types";
import { dataEndField, endNotes, readOnce, reportWindows, type ReportWindows } from "./data-end";
import { blockPeriods, changeOf, columnFor, daysOf, dimensionFor, emptyDataBlock, sortRows, topWithOthers } from "./helpers";
import type { ResolveContext, ResolvedBar, ResolvedDataBlock, ResolvedDonut, ResolvedLine, ResolvedMetric, ResolvedSeriesPoint, ResolvedTable } from "./types";

const SOURCE_LABEL = "Google Analytics 4";
const NO_DATA = `Aucune donnée ${SOURCE_LABEL} sur cette période.`;
const NOT_CONFIGURED = "Google Analytics 4 n'est pas configuré pour ce site.";
const NO_IMPORT = "Aucune donnée Google Analytics 4 n'a encore été importée pour ce site.";

type Ga4Measure = "sessions" | "conversions";
const isGa4Measure = (m: string): m is Ga4Measure => m === "sessions" || m === "conversions";

const round2 = (n: number): number => Math.round(n * 100) / 100;
const num = (v: unknown): number => (v == null ? 0 : Number(v));

interface Coverage {
  earliest: string | null;
  latest: string | null;
}

const joinNotes = (...notes: Array<string | null>): string | null => {
  const kept = notes.filter((n): n is string => n !== null);
  return kept.length > 0 ? kept.join(" ") : null;
};

function coverageNote(period: ReportPeriod, cover: Coverage): string | null {
  if (cover.earliest === null || cover.latest === null) return null;
  if (period.start >= cover.earliest && period.end <= cover.latest) return null;
  return `Données ${SOURCE_LABEL} disponibles seulement du ${formatRangeFr({ from: cover.earliest, to: cover.latest })} : les chiffres portent sur les jours importés.`;
}

/** Fenêtres du bloc ramenées au dernier jour GA4 connu. */
const windowsFor = (ctx: ResolveContext, ready: { cover: Coverage }, current: ReportPeriod, previous: ReportPeriod | null): Promise<ReportWindows> =>
  reportWindows(ctx, "ga4", current, previous, async () => ready.cover.latest);

/** Notes de couverture : la phrase de fin de données (une fois par rapport) puis la couverture, sans redite de la fin. */
function coverageNotes(ctx: ResolveContext, win: ReportWindows, period: ReportPeriod, cover: Coverage): Array<string | null> {
  const startOnly = cover.earliest !== null && period.start < cover.earliest ? coverageNote(period, cover) : null;
  return endNotes(ctx, "ga4", win, coverageNote(period, cover), startOnly);
}

const scopeSql = (rule: PageScopeRule | null): Prisma.Sql => (rule ? Prisma.sql`AND ${landingPathScopeSql(Prisma.sql`"landingPage"`, rule)}` : Prisma.empty);

/** Prérequis communs : propriété renseignée et période importée. Sinon, la note à afficher. */
type Readiness = { ok: true; cover: Coverage; rule: PageScopeRule | null } | { ok: false; note: string };

/** Lu une seule fois par rapport (propriété, couverture, dernier jour GA4, portée) quand le contexte porte l'état partagé. */
const readiness = (ctx: ResolveContext): Promise<Readiness> => readOnce(ctx, "ga4:readiness", () => loadReadiness(ctx.siteId));

async function loadReadiness(siteId: string): Promise<Readiness> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { ga4PropertyId: true } });
  if (!site || !site.ga4PropertyId?.trim()) return { ok: false, note: NOT_CONFIGURED };
  const [agg, run] = await Promise.all([
    prisma.ga4DailyPage.aggregate({ where: { siteId }, _min: { date: true }, _max: { date: true } }),
    prisma.seoSyncRun.findFirst({ where: { siteId, source: "GA4", status: "SUCCESS" }, orderBy: { startedAt: "desc" }, select: { rangeTo: true } }),
  ]);
  if (agg._min.date === null || agg._max.date === null) return { ok: false, note: NO_IMPORT };
  // Dernier jour connu : un jour sans ligne jusqu'à la fin de la dernière collecte réussie est un vrai zéro (GA4 n'écrit pas de ligne sans session).
  const latest = latestGa4Day(agg._max.date, run?.rangeTo) ?? agg._max.date;
  return { ok: true, cover: { earliest: agg._min.date, latest }, rule: await loadPageScopeRule(siteId) };
}

interface DayTotals {
  sessions: Map<string, number>;
  conversions: Map<string, number>;
}

/** Sessions et conversions par jour sur [start, end] (une requête). */
async function dayTotals(siteId: string, start: string, end: string, rule: PageScopeRule | null): Promise<DayTotals> {
  const rows = await prisma.$queryRaw<Array<{ date: string; s: unknown; cv: unknown }>>`
    SELECT date, SUM(sessions) AS s, SUM(conversions) AS cv
    FROM Ga4DailyPage
    WHERE siteId = ${siteId} AND date >= ${start} AND date <= ${end} ${scopeSql(rule)}
    GROUP BY date`;
  return {
    sessions: new Map(rows.map((r) => [r.date, num(r.s)])),
    conversions: new Map(rows.map((r) => [r.date, round2(num(r.cv))])),
  };
}

const sumOf = (m: Map<string, number>): number => round2([...m.values()].reduce((a, b) => a + b, 0));

function pointsOf(range: ReportPeriod, byDate: Map<string, number>, cover: Coverage): ResolvedSeriesPoint[] {
  return daysOf(range).map((date) => {
    const inside = cover.earliest !== null && cover.latest !== null && date >= cover.earliest && date <= cover.latest;
    return { date, value: inside ? (byDate.get(date) ?? 0) : null };
  });
}

async function resolveMetric(block: MetricBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!isGa4Measure(block.measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Google Analytics 4.");
  const ready = await readiness(ctx);
  if (!ready.ok) return emptyDataBlock(block, ctx, ready.note);
  const base = blockPeriods(block, ctx);
  const win = await windowsFor(ctx, ready, base.current, base.previous);
  const { current } = win;
  const previous = win.stale ? null : win.previous;
  const cur = await dayTotals(ctx.siteId, current.start, current.end, ready.rule);
  if (cur.sessions.size === 0) return emptyDataBlock(block, ctx, NO_DATA);
  const prev = previous ? await dayTotals(ctx.siteId, previous.start, previous.end, ready.rule) : null;
  const column = columnFor("ga4", block.measure);
  const value = sumOf(cur[block.measure]);
  const hasPrevious = prev !== null && prev.sessions.size > 0;
  const previousValue = hasPrevious ? sumOf(prev[block.measure]) : null;
  const result: ResolvedMetric = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "ga4",
    period: current,
    previousPeriod: previous,
    type: "metric",
    ...dataEndField(win),
    column,
    value,
    previous: previousValue,
    change: changeOf(value, previousValue, column.lowerIsBetter),
    note: joinNotes(...coverageNotes(ctx, win, current, ready.cover), previous && !hasPrevious ? `Aucune donnée ${SOURCE_LABEL} sur la période de comparaison.` : null),
  };
  return result;
}

async function resolveLine(block: LineBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!block.measures.every(isGa4Measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Google Analytics 4.");
  const ready = await readiness(ctx);
  if (!ready.ok) return emptyDataBlock(block, ctx, ready.note);
  const base = blockPeriods(block, ctx);
  const win = await windowsFor(ctx, ready, base.current, base.previous);
  const { current } = win;
  const previous = win.stale ? null : win.previous;
  const cur = await dayTotals(ctx.siteId, current.start, current.end, ready.rule);
  if (cur.sessions.size === 0) return emptyDataBlock(block, ctx, NO_DATA);
  const prev = previous ? await dayTotals(ctx.siteId, previous.start, previous.end, ready.rule) : null;
  const series: ResolvedLine["series"] = block.measures.map((m) => ({
    column: columnFor("ga4", m),
    points: pointsOf(current, cur[m as Ga4Measure], ready.cover),
    previousPoints: previous && prev ? pointsOf(previous, prev[m as Ga4Measure], ready.cover) : null,
  }));
  return {
    id: block.id,
    title: dataBlockTitle(block),
    source: "ga4",
    period: current,
    previousPeriod: previous,
    type: "line",
    ...dataEndField(win),
    series,
    note: joinNotes(...coverageNotes(ctx, win, current, ready.cover)),
  };
}

interface PageRow {
  label: string;
  sessions: number;
  conversions: number;
}

/** Pages d'arrivée de la période, regroupées par clé normalisée. */
async function pageRows(siteId: string, period: ReportPeriod, rule: PageScopeRule | null): Promise<{ rows: PageRow[]; notSetSessions: number }> {
  const raw = await prisma.$queryRaw<Array<{ landingPage: string; s: unknown; cv: unknown }>>`
    SELECT landingPage, SUM(sessions) AS s, SUM(conversions) AS cv
    FROM Ga4DailyPage
    WHERE siteId = ${siteId} AND date >= ${period.start} AND date <= ${period.end} ${scopeSql(rule)}
    GROUP BY landingPage`;
  const groups = new Map<string, { sessions: number; conversions: number; variants: Map<string, number> }>();
  let notSetSessions = 0;
  for (const r of raw) {
    const key = normalizePageKey(r.landingPage);
    const sessions = num(r.s);
    if (isNotSetPage(key)) {
      notSetSessions += sessions;
      continue;
    }
    const g = groups.get(key) ?? { sessions: 0, conversions: 0, variants: new Map<string, number>() };
    g.sessions += sessions;
    g.conversions += num(r.cv);
    const display = pageDisplayPath(r.landingPage);
    g.variants.set(display, (g.variants.get(display) ?? 0) + sessions);
    groups.set(key, g);
  }
  const rows = [...groups.entries()].map(([key, g]) => {
    const best = [...g.variants.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    return { label: best ? best[0] : key, sessions: g.sessions, conversions: round2(g.conversions) };
  });
  return { rows, notSetSessions };
}

/** Lignes d'une dimension (page ou jour) pour les tableaux, barres et anneaux. */
async function dimensionRows(
  block: TableBlock | BarBlock | DonutBlock,
  ctx: ResolveContext,
  current: ReportPeriod,
  ready: { cover: Coverage; rule: PageScopeRule | null },
): Promise<{ rows: PageRow[]; note: () => string | null; period: ReportPeriod; win: ReportWindows }> {
  const win = await windowsFor(ctx, ready, current, null);
  const shown = win.current;
  if (block.dimension === "date") {
    const totals = await dayTotals(ctx.siteId, shown.start, shown.end, ready.rule);
    const rows = [...totals.sessions.keys()].sort().map((d) => ({ label: formatDayFr(d), sessions: totals.sessions.get(d) ?? 0, conversions: totals.conversions.get(d) ?? 0 }));
    return { rows, note: () => joinNotes(...coverageNotes(ctx, win, shown, ready.cover)), period: shown, win };
  }
  const { rows, notSetSessions } = await pageRows(ctx.siteId, shown, ready.rule);
  const notSet = notSetSessions > 0 ? `Les ${notSetSessions.toLocaleString("fr-FR")} sessions sans page d'arrivée connue ne figurent pas dans ce classement.` : null;
  return { rows, note: () => joinNotes(...coverageNotes(ctx, win, shown, ready.cover), notSet), period: shown, win };
}

async function resolveTable(block: TableBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!block.measures.every(isGa4Measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Google Analytics 4.");
  if (block.dimension !== "date" && block.dimension !== "page") return emptyDataBlock(block, ctx, "Cette dimension n'existe pas pour Google Analytics 4.");
  const ready = await readiness(ctx);
  if (!ready.ok) return emptyDataBlock(block, ctx, ready.note);
  const { current } = blockPeriods(block, ctx);
  const data = await dimensionRows(block, ctx, current, ready);
  if (data.rows.length === 0) return emptyDataBlock(block, ctx, NO_DATA);
  const sortKey = block.sortBy ?? block.measures[0];
  const sortIndex = Math.max(0, (block.measures as string[]).indexOf(sortKey));
  const rows = sortRows(
    data.rows.map((r) => ({ label: r.label, values: block.measures.map((m) => r[m as Ga4Measure]) as Array<number | null> })),
    sortIndex,
    block.sortDir,
  ).slice(0, block.limit);
  const result: ResolvedTable = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "ga4",
    period: data.period,
    ...dataEndField(data.win),
    previousPeriod: null,
    type: "table",
    dimension: dimensionFor("ga4", block.dimension),
    columns: block.measures.map((m) => columnFor("ga4", m)),
    rows,
    note: data.note(),
  };
  return result;
}

async function resolveBar(block: BarBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!isGa4Measure(block.measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Google Analytics 4.");
  if (block.dimension !== "page") return emptyDataBlock(block, ctx, block.dimension === "date" ? "Pour une évolution dans le temps, utilisez une courbe." : "Cette dimension n'existe pas pour Google Analytics 4.");
  const ready = await readiness(ctx);
  if (!ready.ok) return emptyDataBlock(block, ctx, ready.note);
  const { current } = blockPeriods(block, ctx);
  const data = await dimensionRows(block, ctx, current, ready);
  const measure = block.measure;
  const items = data.rows
    .map((r) => ({ label: r.label, value: r[measure] }))
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "fr"))
    .slice(0, block.limit);
  if (items.length === 0) return emptyDataBlock(block, ctx, NO_DATA);
  const result: ResolvedBar = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "ga4",
    period: data.period,
    ...dataEndField(data.win),
    previousPeriod: null,
    type: "bar",
    column: columnFor("ga4", measure),
    dimension: dimensionFor("ga4", block.dimension),
    items,
    note: data.note(),
  };
  return result;
}

async function resolveDonut(block: DonutBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (!isGa4Measure(block.measure)) return emptyDataBlock(block, ctx, "Cette mesure n'existe pas pour Google Analytics 4.");
  if (block.dimension !== "page") return emptyDataBlock(block, ctx, block.dimension === "date" ? "Un anneau répartit entre des catégories, pas entre des dates." : "Cette dimension n'existe pas pour Google Analytics 4.");
  const ready = await readiness(ctx);
  if (!ready.ok) return emptyDataBlock(block, ctx, ready.note);
  const { current } = blockPeriods(block, ctx);
  const data = await dimensionRows(block, ctx, current, ready);
  const measure = block.measure;
  const all = data.rows.map((r) => ({ label: r.label, value: r[measure] })).filter((i) => i.value > 0);
  const total = round2(all.reduce((sum, i) => sum + i.value, 0));
  if (total <= 0) return emptyDataBlock(block, ctx, NO_DATA);
  const result: ResolvedDonut = {
    id: block.id,
    title: dataBlockTitle(block),
    source: "ga4",
    period: data.period,
    ...dataEndField(data.win),
    previousPeriod: null,
    type: "donut",
    column: columnFor("ga4", measure),
    dimension: dimensionFor("ga4", block.dimension),
    items: topWithOthers(all, block.limit),
    total,
    note: data.note(),
  };
  return result;
}

/** Résout un bloc de données dont la source est Google Analytics 4. */
export async function resolveGa4Block(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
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
