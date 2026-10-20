/**
 * Lectures Search Console du module SEO (lots 2, 3 et 4). Contrat des types : `gsc-queries-types.ts` (ré-exporté ici).
 *
 * Règles communes :
 * - Les périodes viennent de `resolvePeriod` (`period.ts`) ; `period.previous` null = pas de comparaison.
 * - `ctr` = clics / impressions (0 si aucune impression) ; `position` = moyenne pondérée par les impressions (0 si aucune).
 *   Dans le résumé (`totals`), ctr et position valent null (pas 0) quand la période courante n'a aucune impression.
 * - Variations relatives = (courant - précédent) / précédent, null si le précédent est absent ou nul ;
 *   la position utilise une différence absolue (négatif = amélioration).
 * - Période précédente sans aucun jour de données : `previous` et `change` valent null (jamais 0).
 * - `getGscOverview` ne lit QUE `GscDay` (device = 'ALL') : jamais `GscRow` (au plus 365 lignes pour 12 mois).
 * - Les tableaux par dimension agrègent en SQL en UNE passe (sommes conditionnelles courant / précédent, total par fenêtre,
 *   LIMIT), sans charger les lignes en mémoire ; la dimension « device » lit `GscDay` (totaux exacts, instantanés).
 * - Départage des égalités en SQL : ordre binaire de la clé (et non l'ordre linguistique).
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { computeDelta, eachDay } from "@/lib/seo/period";
import type { DateRange, GscTotals, IsoDate, ResolvedPeriod } from "@/lib/seo/types";
import type {
  GscCtrPoint,
  GscDataBounds,
  GscDimension,
  GscDimensionResult,
  GscDimensionRow,
  GscMetricDelta,
  GscMetricKey,
  GscMover,
  GscMovers,
  GscOverview,
  GscSyncRunInfo,
  GscSyncState,
  GscTrendPoint,
  GscTrendSeries,
} from "./gsc-queries-types";

export type * from "./gsc-queries-types";

export const DEFAULT_DIMENSION_LIMIT = 1000;
export const DEFAULT_MOVERS_LIMIT = 10;

const METRICS: GscMetricKey[] = ["clicks", "impressions", "ctr", "position"];
const METRIC_LABELS: Record<GscMetricKey, string> = { clicks: "Clics", impressions: "Impressions", ctr: "CTR", position: "Position" };

// ── Logique pure ─────────────────────────────────────────────

/** Une journée agrégée (ligne `GscDay`). */
export interface DayMetrics {
  date: IsoDate;
  clicks: number;
  impressions: number;
  position: number;
}

/** Totaux à partir de sommes brutes. `positionWeighted` = somme de (position × impressions). */
export function totalsFromSums(clicks: number, impressions: number, positionWeighted: number): GscTotals {
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: impressions > 0 ? positionWeighted / impressions : 0,
  };
}

/** Agrège des journées : clics et impressions sommés, ctr recalculé, position pondérée par les impressions. */
export function aggregateDays(days: DayMetrics[]): GscTotals {
  let clicks = 0;
  let impressions = 0;
  let pw = 0;
  for (const d of days) {
    clicks += d.clicks;
    impressions += d.impressions;
    pw += d.position * d.impressions;
  }
  return totalsFromSums(clicks, impressions, pw);
}

/**
 * Valeur et variation d'un indicateur dans le résumé. `previous` null si la comparaison est absente ou si la période précédente
 * n'a aucun jour de données ; `change` : relative, sauf la position (différence absolue courant - précédent).
 */
export function metricDelta(metric: GscMetricKey, current: number | null, previous: number | null): GscMetricDelta {
  if (previous == null || !Number.isFinite(previous)) return { current, previous: null, change: null };
  if (current == null) return { current, previous, change: null };
  if (metric === "position") return { current, previous, change: current - previous };
  return { current, previous, change: previous === 0 ? null : (current - previous) / previous };
}

/** Totaux du résumé : ctr et position null sans impression. `prev` null = pas de période précédente exploitable (aucun jour). */
export function overviewTotals(cur: GscTotals, prev: GscTotals | null): Record<GscMetricKey, GscMetricDelta> {
  const val = (t: GscTotals, m: GscMetricKey): number | null => ((m === "ctr" || m === "position") && t.impressions <= 0 ? null : t[m]);
  const out = {} as Record<GscMetricKey, GscMetricDelta>;
  for (const m of METRICS) out[m] = metricDelta(m, val(cur, m), prev ? val(prev, m) : null);
  return out;
}

/**
 * Valeur d'un indicateur pour une journée. Jour absent : 0 pour clics et impressions, null pour ctr et position
 * (un 0 se lirait « mieux que 1 » sur un axe de position). Jour sans impression : ctr null.
 */
function metricOf(day: DayMetrics | undefined, metric: GscMetricKey): number | null {
  if (metric === "clicks" || metric === "impressions") return day ? day[metric] : 0;
  if (!day) return null;
  if (metric === "ctr") return day.impressions > 0 ? day.clicks / day.impressions : null;
  return day.position;
}

/** Un point par jour de `range` (jour sans donnée : 0 pour clics / impressions, null pour ctr / position). */
export function fillDays(range: DateRange, byDate: Map<IsoDate, DayMetrics>, metric: GscMetricKey): GscTrendPoint[] {
  return eachDay(range).map((date) => ({ date, value: metricOf(byDate.get(date), metric) }));
}

/** Variation relative ; null si le précédent est absent ou nul. */
export function relativeChange(current: number, previous: number | null | undefined): number | null {
  return computeDelta(current, previous).change;
}

/** Variations d'une ligne par rapport à la période précédente (positionDiff : différence absolue). */
export function computeRowChanges(
  current: GscTotals,
  previous: GscTotals | null,
): Pick<GscDimensionRow, "clicksChange" | "impressionsChange" | "ctrChange" | "positionDiff"> {
  if (!previous) return { clicksChange: null, impressionsChange: null, ctrChange: null, positionDiff: null };
  return {
    clicksChange: relativeChange(current.clicks, previous.clicks),
    impressionsChange: relativeChange(current.impressions, previous.impressions),
    ctrChange: relativeChange(current.ctr, previous.ctr),
    positionDiff: current.position - previous.position,
  };
}

// ── Accès base ───────────────────────────────────────────────

const num = (v: unknown): number => (v == null ? 0 : Number(v));

/** Colonnes autorisées par dimension (jamais d'identifiant venu de l'extérieur dans le SQL). */
const DIMENSION_COLUMN: Record<GscDimension, Prisma.Sql> = {
  query: Prisma.sql`"query"`,
  page: Prisma.sql`"page"`,
  country: Prisma.sql`"country"`,
  device: Prisma.sql`"device"`,
};

/** Premier et dernier jour stockés (GscDay, device = 'ALL'). `null` / `null` si rien n'a été importé. */
export async function getGscBounds(siteId: string): Promise<GscDataBounds> {
  const agg = await prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _min: { date: true }, _max: { date: true } });
  return { earliest: agg._min.date ?? null, latest: agg._max.date ?? null };
}

async function loadDays(siteId: string, range: DateRange): Promise<Map<IsoDate, DayMetrics>> {
  const rows = await prisma.gscDay.findMany({
    where: { siteId, device: "ALL", date: { gte: range.from, lte: range.to } },
    select: { date: true, clicks: true, impressions: true, position: true },
  });
  return new Map(rows.map((r) => [r.date, r]));
}

/**
 * Vue d'ensemble : totaux (avec variation) et une série par indicateur. Lit uniquement `GscDay` (device = 'ALL').
 * Séries : un point par jour (jours manquants : 0 pour clics / impressions, null pour ctr / position) ; `previous` aligné par rang, présent seulement avec comparaison.
 */
export async function getGscOverview(siteId: string, period: ResolvedPeriod): Promise<GscOverview> {
  const [bounds, cur, prev] = await Promise.all([
    getGscBounds(siteId),
    loadDays(siteId, period.current),
    period.previous ? loadDays(siteId, period.previous) : Promise.resolve(null),
  ]);
  const totals = overviewTotals(aggregateDays([...cur.values()]), prev && prev.size > 0 ? aggregateDays([...prev.values()]) : null);

  const series = {} as GscOverview["series"];
  for (const m of METRICS) {
    const s: GscTrendSeries = { id: m, label: METRIC_LABELS[m], points: fillDays(period.current, cur, m) };
    if (prev && period.previous) s.previous = fillDays(period.previous, prev, m);
    series[m] = s;
  }
  return { hasData: cur.size > 0, bounds, totals, series };
}

/** Somme conditionnelle sur une période (colonne ou produit de colonnes), 0 hors période. */
function sumIn(range: DateRange, expr: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`SUM(CASE WHEN "date" >= ${range.from} AND "date" <= ${range.to} THEN ${expr} ELSE 0 END)`;
}

/**
 * La période a-t-elle au moins une ligne (GscRow, ou GscDay hors 'ALL' pour les appareils) ? Recherche d'index (LIMIT 1), instantanée.
 * Sert à ne pas payer les sommes de la période précédente quand elle est vide (cas courant : 12 mois sur un historique de 12 mois).
 */
async function hasRows(siteId: string, range: DateRange, onDays: boolean): Promise<boolean> {
  const rows = onDays
    ? await prisma.$queryRaw<unknown[]>`SELECT 1 AS x FROM "GscDay" WHERE "siteId" = ${siteId} AND "date" >= ${range.from} AND "date" <= ${range.to} AND "device" <> 'ALL' LIMIT 1`
    : await prisma.$queryRaw<unknown[]>`SELECT 1 AS x FROM "GscRow" WHERE "siteId" = ${siteId} AND "date" >= ${range.from} AND "date" <= ${range.to} LIMIT 1`;
  return rows.length > 0;
}

interface PassRow {
  k: unknown;
  c: unknown;
  i: unknown;
  pw: unknown;
  pc: unknown;
  pi: unknown;
  ppw: unknown;
  pn: unknown;
  total: unknown;
}

/**
 * Expression de regroupement : `col || ''` empêche SQLite de choisir l'index (siteId, page|query, date) pour éviter le tri, ce qui
 * lui faisait parcourir TOUT l'index en accès aléatoire sur de longues périodes (18 s pour 1,46 M lignes au lieu de 4 s) ;
 * on garde ainsi l'index (siteId, date, ...) borné par la période.
 */
function groupExpr(col: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`${col} || ''`;
}

const COL_CLICKS = Prisma.sql`"clicks"`;
const COL_IMPR = Prisma.sql`"impressions"`;
const COL_PW = Prisma.sql`"position" * "impressions"`;
const ONE = Prisma.sql`1`;

/**
 * Tableau par requête / page / pays / appareil sur la période courante, avec la période précédente attachée.
 * UNE passe SQL : sommes conditionnelles (courant, précédent), `total` par fenêtre `COUNT(*) OVER ()` (clés ayant des impressions
 * sur la période courante), tri clics, impressions, clé. `device` lit `GscDay` (lignes ≠ 'ALL').
 */
export async function getGscDimension(
  siteId: string,
  period: ResolvedPeriod,
  dimension: GscDimension,
  opts: { limit?: number } = {},
): Promise<GscDimensionResult> {
  const limit = Math.max(1, Math.floor(opts.limit ?? DEFAULT_DIMENSION_LIMIT));
  const col = DIMENSION_COLUMN[dimension];
  const groupBy = groupExpr(col);
  const cur = period.current;
  const prev = period.previous && (await hasRows(siteId, period.previous, dimension === "device")) ? period.previous : null;
  const lo = prev && prev.from < cur.from ? prev.from : cur.from;
  const hi = prev && prev.to > cur.to ? prev.to : cur.to;
  const zero = Prisma.sql`0`;
  // Sans période précédente le WHERE borne déjà la période courante : SUM simple (environ 25 % plus rapide que SUM(CASE ...)).
  const curSum = (expr: Prisma.Sql) => (prev ? sumIn(cur, expr) : Prisma.sql`SUM(${expr})`);
  const source =
    dimension === "device"
      ? Prisma.sql`"GscDay" WHERE "siteId" = ${siteId} AND "device" <> 'ALL'`
      : Prisma.sql`"GscRow" WHERE "siteId" = ${siteId}`;
  const rows = await prisma.$queryRaw<PassRow[]>`
    SELECT ${col} AS k,
      ${curSum(COL_CLICKS)} AS c, ${curSum(COL_IMPR)} AS i, ${curSum(COL_PW)} AS pw,
      ${prev ? sumIn(prev, COL_CLICKS) : zero} AS pc, ${prev ? sumIn(prev, COL_IMPR) : zero} AS pi,
      ${prev ? sumIn(prev, COL_PW) : zero} AS ppw, ${prev ? sumIn(prev, ONE) : zero} AS pn,
      COUNT(*) OVER () AS total
    FROM ${source} AND "date" >= ${lo} AND "date" <= ${hi}
    GROUP BY ${groupBy}
    HAVING i > 0
    ORDER BY c DESC, i DESC, k ASC
    LIMIT ${limit}`;
  const total = rows.length > 0 ? num(rows[0].total) : 0;
  const out: GscDimensionRow[] = rows.map((r) => {
    const current = totalsFromSums(num(r.c), num(r.i), num(r.pw));
    const previous = prev && num(r.pn) > 0 ? totalsFromSums(num(r.pc), num(r.pi), num(r.ppw)) : null;
    return { key: String(r.k), ...current, previous, ...computeRowChanges(current, previous) };
  });
  return { dimension, rows: out, total, truncated: total > out.length };
}

/**
 * CTR par position : chaque ligne `GscRow` est rangée selon sa position moyenne arrondie (bornée à 1..20 ; 20 = « 20 et plus »).
 * Un seul GROUP BY. Ne renvoie que les positions ayant des impressions, triées par position.
 */
export async function getGscCtrByPosition(siteId: string, period: ResolvedPeriod): Promise<GscCtrPoint[]> {
  const { from, to } = period.current;
  const rows = await prisma.$queryRaw<Array<{ p: unknown; c: unknown; i: unknown }>>`
    SELECT MIN(20, MAX(1, CAST(ROUND("position") AS INTEGER))) AS p, SUM("clicks") AS c, SUM("impressions") AS i
    FROM "GscRow"
    WHERE "siteId" = ${siteId} AND "date" >= ${from} AND "date" <= ${to}
    GROUP BY p
    HAVING i > 0
    ORDER BY p ASC`;
  return rows.map((r) => {
    const clicks = num(r.c);
    const impressions = num(r.i);
    return { position: num(r.p), impressions, clicks, ctr: clicks / impressions };
  });
}

interface MoverRow {
  side: unknown;
  k: unknown;
  c: unknown;
  pc: unknown;
  i: unknown;
  pw: unknown;
}

/**
 * Requêtes ou pages en plus forte hausse / baisse de clics entre la période précédente et la courante
 * (union des clés des deux périodes). Vides sans période précédente.
 * UNE agrégation SQL (sommes conditionnelles) puis deux top-N (hausses, baisses) dans la même requête : seules `2 x limit` lignes remontent.
 */
export async function getGscMovers(
  siteId: string,
  period: ResolvedPeriod,
  dimension: "query" | "page",
  opts: { limit?: number } = {},
): Promise<GscMovers> {
  // Sans période précédente (ou sans aucune donnée dessus) : pas de comparaison possible, donc ni hausses ni baisses.
  if (!period.previous || !(await hasRows(siteId, period.previous, false))) return { dimension, gains: [], losses: [] };
  const limit = Math.max(1, Math.floor(opts.limit ?? DEFAULT_MOVERS_LIMIT));
  const col = DIMENSION_COLUMN[dimension];
  const groupBy = groupExpr(col);
  const cur = period.current;
  const prev = period.previous;
  const lo = prev.from < cur.from ? prev.from : cur.from;
  const hi = prev.to > cur.to ? prev.to : cur.to;
  const rows = await prisma.$queryRaw<MoverRow[]>`
    WITH a AS MATERIALIZED (
      SELECT ${col} AS k, ${sumIn(cur, COL_CLICKS)} AS c, ${sumIn(prev, COL_CLICKS)} AS pc,
        ${sumIn(cur, COL_IMPR)} AS i, ${sumIn(cur, COL_PW)} AS pw
      FROM "GscRow"
      WHERE "siteId" = ${siteId} AND "date" >= ${lo} AND "date" <= ${hi}
      GROUP BY ${groupBy}
      HAVING c <> pc
    )
    SELECT * FROM (SELECT 1 AS side, k, c, pc, i, pw FROM a WHERE c > pc ORDER BY c - pc DESC, k ASC LIMIT ${limit})
    UNION ALL
    SELECT * FROM (SELECT 2 AS side, k, c, pc, i, pw FROM a WHERE c < pc ORDER BY c - pc ASC, k ASC LIMIT ${limit})`;
  const toMover = (r: MoverRow): GscMover => {
    const clicks = num(r.c);
    const previousClicks = num(r.pc);
    const impressions = num(r.i);
    return {
      key: String(r.k),
      clicks,
      previousClicks,
      delta: clicks - previousClicks,
      change: previousClicks === 0 ? null : (clicks - previousClicks) / previousClicks,
      impressions,
      position: impressions > 0 ? num(r.pw) / impressions : 0,
    };
  };
  const side = (n: number) => rows.filter((r) => num(r.side) === n).map(toMover);
  return { dimension, gains: side(1), losses: side(2) };
}

function toRunInfo(r: {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  rowCount: number;
  rangeFrom: string | null;
  rangeTo: string | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}): GscSyncRunInfo {
  return {
    id: r.id,
    kind: r.kind as GscSyncRunInfo["kind"],
    status: r.status as GscSyncRunInfo["status"],
    attempts: r.attempts,
    rowCount: r.rowCount,
    rangeFrom: r.rangeFrom,
    rangeTo: r.rangeTo,
    error: r.error,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}

/** État de la collecte Search Console : dernière collecte, dernière réussie, en cours ?, historique repris ? */
export async function getGscSyncState(siteId: string): Promise<GscSyncState> {
  const base = { siteId, source: "GSC" as const };
  const order = [{ startedAt: "desc" as const }, { id: "desc" as const }];
  const [latest, lastSuccess, running, backfill] = await Promise.all([
    prisma.seoSyncRun.findFirst({ where: base, orderBy: order }),
    prisma.seoSyncRun.findFirst({ where: { ...base, status: "SUCCESS" }, orderBy: order }),
    prisma.seoSyncRun.findFirst({ where: { ...base, status: { in: ["RUNNING", "RETRYING"] } }, select: { id: true } }),
    prisma.seoSyncRun.findFirst({ where: { ...base, kind: "BACKFILL", status: "SUCCESS" }, select: { id: true } }),
  ]);
  return {
    latest: latest ? toRunInfo(latest) : null,
    lastSuccess: lastSuccess ? toRunInfo(lastSuccess) : null,
    running: running != null,
    backfillDone: backfill != null,
  };
}
