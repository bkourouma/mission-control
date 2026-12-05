/**
 * Lectures Search Console du module SEO (écrans Search Console). Contrat des types : `gsc-queries-types.ts` (ré-exporté ici).
 *
 * Règles communes :
 * - Les périodes viennent de `resolvePeriod` (`period.ts`) ; `period.previous` null = pas de comparaison.
 * - `ctr` = clics / impressions (0 si aucune impression) ; `position` = moyenne pondérée par les impressions (0 si aucune).
 *   Dans le résumé (`totals`), ctr et position valent null (pas 0) quand la période courante n'a aucune impression.
 * - Variations relatives = (courant - précédent) / précédent, null si le précédent est absent ou nul ;
 *   la position utilise une différence absolue (négatif = amélioration).
 * - Période précédente sans aucun jour de données : `previous` et `change` valent null (jamais 0).
 * - `getGscOverview` d'une propriété entière ne lit QUE `GscDay` (device = 'ALL') : jamais `GscRow` (au plus 365 lignes pour 12 mois).
 * - Les tableaux par dimension agrègent en SQL en UNE passe (sommes conditionnelles courant / précédent, total par fenêtre,
 *   LIMIT), sans charger les lignes en mémoire. Requête, page et pays lisent les agrégats par jour (`GscQueryDay`, `GscPageDay`,
 *   `GscCountryDay`, positionSum = Σ position × impressions) quand le site en a ; SANS agrégat pour le site (pas encore
 *   reconstruits, tests qui ne remplissent que `GscRow`), ils lisent `GscRow` : résultats identiques. La dimension « device »
 *   lit `GscDay` (totaux exacts, instantanés). Le CTR par position reste sur `GscRow` (répartition par ligne).
 * - Portée du site (`Site.scope`, `scope-filter.ts`) : DOMAIN / SUBDOMAIN, aucun filtre. SUBFOLDER / URL : requête, pays, appareil,
 *   CTR par position et mouvements de requêtes lisent `GscRow` filtrée par page ; page et mouvements de pages lisent `GscPageDay`
 *   filtré ; la vue d'ensemble somme `GscPageDay` filtré par date. HYPOTHÈSE MÉTIER : pour une portée restreinte, les totaux
 *   n'incluent PAS les requêtes anonymisées par Google (absentes de `GscRow`, donc rattachables à aucune page) ; les résultats
 *   portent `scopeRestricted: true` pour que l'écran l'indique. La règle est lue une fois par appel public (option `scopeRule`).
 * - Filtre de marque (`opts.brand`, mode « brand » / « nonbrand ») : condition `brandFilterSql` sur la colonne « query ». Vue d'ensemble :
 *   somme par date de `GscQueryDay` (propriété entière avec agrégats) sinon de `GscRow` (+ portée), jamais `GscDay` (sans requête).
 *   Requête : `GscQueryDay` (propriété entière avec agrégats) sinon `GscRow` ; page, pays, appareil, CTR par position : `GscRow`
 *   (+ portée) ; mouvements : comme les tableaux. HYPOTHÈSE MÉTIER prudente : les clics et impressions des requêtes anonymisées par
 *   Google (absentes de `GscRow` et de `GscQueryDay`) ne sont attribués ni à la marque ni au hors-marque ; ils sont donc exclus de
 *   ces chiffres, et les résultats portent `brandRestricted: true` pour que l'écran l'indique. Mode « all » ou absent : SQL inchangé.
 * - Départage des égalités en SQL : ordre binaire de la clé (et non l'ordre linguistique).
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { computeDelta, eachDay } from "@/lib/seo/period";
import { isPurgePending, REAL_RUNS } from "@/lib/seo/purge";
import { gscPageScopeSql, loadPageScopeRule, type PageScopeRule } from "@/lib/seo/scope-filter";
import { isRunAlive } from "@/lib/seo/sync-liveness";
import { BRAND_TERM_MIN_CHARS, foldBrandText, type BrandFilter } from "./gsc-brand";
import { brandFilterSql, brandSqlCondition } from "./gsc-brand-sql";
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

/** Options communes des lectures : la règle de portée peut être fournie (déjà lue) pour éviter une lecture du site par appel. */
export interface GscReadOptions {
  /**
   * Règle de portée du site (`pageScopeRule`). `undefined` : lue en base (`loadPageScopeRule`, une lecture par appel public) ;
   * `null` : propriété entière, aucun filtre.
   */
  scopeRule?: PageScopeRule | null;
  /** Filtre de marque (mode « brand » / « nonbrand ») ; « all », null ou absent : aucune restriction, SQL inchangé. */
  brand?: BrandFilter | null;
}

const QUERY_COL = Prisma.sql`"query"`;

/** Dates couvertes par la période courante et la précédente : les requêtes distinctes à plier (un sur-ensemble ne change aucun classement). */
function periodSpan(period: ResolvedPeriod): DateRange {
  const { current, previous } = period;
  return { from: previous && previous.from < current.from ? previous.from : current.from, to: previous && previous.to > current.to ? previous.to : current.to };
}

/** `brandRestricted: true` seulement quand un filtre de marque est actif (clé absente sinon : résultats « Tout » inchangés). */
const brandFlag = (cond: Prisma.Sql | null): { brandRestricted?: true } => (cond ? { brandRestricted: true } : {});

/** Condition de marque sur la colonne « query » (null si aucun filtre actif). */
function brandCond(siteId: string, opts: GscReadOptions | undefined, period: ResolvedPeriod): Prisma.Sql | null {
  return brandFilterSql(QUERY_COL, opts?.brand, siteId, periodSpan(period));
}

/** Règle de portée du site (lue en base ou fournie par l'appelant) ; null = propriété entière. */
export async function resolveScopeRule(siteId: string, opts: GscReadOptions | undefined): Promise<PageScopeRule | null> {
  return opts?.scopeRule !== undefined ? opts.scopeRule : loadPageScopeRule(siteId);
}

/** Le site a-t-il une portée restreinte (SUBFOLDER / URL) ? Même lecture que celle des tableaux : à afficher avec les chiffres du CTR par position. */
export async function getGscScopeRestricted(siteId: string, opts: GscReadOptions = {}): Promise<boolean> {
  return (await resolveScopeRule(siteId, opts)) !== null;
}

/**
 * Source d'une lecture : `from` = table et condition de site (et de portée), à compléter par `AND "date" ...` ; `pw` = expression
 * de la somme de (position × impressions) pour UNE ligne de la table (le produit pour GscRow / GscDay, `positionSum` pour un agrégat).
 */
interface Source {
  from: Prisma.Sql;
  pw: Prisma.Sql;
  /**
   * La table a un index COUVRANT ordonné par clé (siteId, clé, date, clicks, impressions, positionSum) : le regroupement suit alors
   * l'ordre de l'index (sans table temporaire ni accès à la table), on groupe sur la colonne nue au lieu de `col || ''`.
   */
  keyCovered?: boolean;
}

const PW_ROW = Prisma.sql`"position" * "impressions"`;
const PW_AGG = Prisma.sql`"positionSum"`;

/** Tables d'agrégats par jour, par dimension (jamais d'identifiant venu de l'extérieur dans le SQL). */
const AGGREGATE_TABLE: Record<"query" | "page" | "country", Prisma.Sql> = {
  query: Prisma.sql`"GscQueryDay"`,
  page: Prisma.sql`"GscPageDay"`,
  country: Prisma.sql`"GscCountryDay"`,
};

/**
 * Le site a-t-il au moins une ligne dans l'agrégat de cette dimension ? Recherche d'index par site (LIMIT 1), bon marché.
 * Sinon (agrégats pas encore reconstruits, bases de test qui ne remplissent que GscRow), les lectures se replient sur GscRow.
 */
async function hasAggregates(siteId: string, dimension: "query" | "page" | "country"): Promise<boolean> {
  const where = { siteId };
  const select = { id: true };
  const row =
    dimension === "query"
      ? await prisma.gscQueryDay.findFirst({ where, select })
      : dimension === "page"
        ? await prisma.gscPageDay.findFirst({ where, select })
        : await prisma.gscCountryDay.findFirst({ where, select });
  return row !== null;
}

/** Condition de portée sur la colonne « page » (vide sans règle). */
function scopeAnd(rule: PageScopeRule | null): Prisma.Sql {
  return rule ? Prisma.sql` AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}` : Prisma.empty;
}

/** GscRow du site, filtrée par la portée : seule source qui porte à la fois la page, la requête, le pays et l'appareil. */
function rowSource(siteId: string, rule: PageScopeRule | null, cond: Prisma.Sql | null = null): Source {
  return { from: Prisma.sql`"GscRow" WHERE "siteId" = ${siteId}${scopeAnd(rule)}${cond ? Prisma.sql` AND ${cond}` : Prisma.empty}`, pw: PW_ROW };
}

/**
 * La table d'agrégat a-t-elle un index couvrant ordonné par clé (un index qui contient `positionSum`) ? Recommandé pour les 12 mois
 * (voir le banc `gsc-queries.perf.test.ts`, SEO_PERF_COVER=agg) : sans lui on garde l'index (siteId, date, clé) et `col || ''`.
 * Lecture du catalogue SQLite (instantanée) ; le nom de la table vient du code, jamais de l'extérieur.
 */
async function hasKeyCoveringIndex(table: "GscQueryDay" | "GscPageDay"): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<unknown[]>(
    `SELECT 1 AS x FROM pragma_index_list('${table}') il, pragma_index_info(il.name) ii WHERE ii.name = 'positionSum' LIMIT 1`,
  );
  return rows.length > 0;
}

/**
 * Source d'un tableau par dimension.
 * - Propriété entière : l'agrégat de la dimension (requête, page, pays) s'il existe pour le site, sinon GscRow ; appareil : GscDay.
 * - Portée restreinte : page → GscPageDay filtré (GscRow si l'agrégat manque) ; requête, pays, appareil → GscRow filtrée
 *   (les agrégats par requête / pays / jour n'ont pas de page, GscDay non plus).
 */
async function dimensionSource(siteId: string, dimension: GscDimension, rule: PageScopeRule | null, cond: Prisma.Sql | null = null): Promise<Source> {
  if (cond) {
    // Filtre de marque : seul GscQueryDay (propriété entière) porte la requête avec les agrégats ; le reste lit GscRow.
    if (dimension === "query" && !rule && (await hasAggregates(siteId, "query"))) {
      return { from: Prisma.sql`"GscQueryDay" WHERE "siteId" = ${siteId} AND ${cond}`, pw: PW_AGG, keyCovered: await hasKeyCoveringIndex("GscQueryDay") };
    }
    return rowSource(siteId, rule, cond);
  }
  if (dimension === "device") {
    return rule ? rowSource(siteId, rule) : { from: Prisma.sql`"GscDay" WHERE "siteId" = ${siteId} AND "device" <> 'ALL'`, pw: PW_ROW };
  }
  if ((dimension === "page" || !rule) && (await hasAggregates(siteId, dimension))) {
    const keyCovered = dimension === "country" ? false : await hasKeyCoveringIndex(dimension === "query" ? "GscQueryDay" : "GscPageDay");
    return { from: Prisma.sql`${AGGREGATE_TABLE[dimension]} WHERE "siteId" = ${siteId}${scopeAnd(dimension === "page" ? rule : null)}`, pw: PW_AGG, keyCovered };
  }
  return rowSource(siteId, rule);
}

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
 * Journées d'un site à portée restreinte : GscDay n'a pas de page, on somme donc les pages de la portée (GscPageDay filtré,
 * à défaut GscRow filtrée) par date. HYPOTHÈSE MÉTIER : ces totaux n'incluent pas les requêtes anonymisées (absentes de GscRow),
 * contrairement à ceux d'un site à propriété entière (GscDay).
 */
async function loadScopedDays(siteId: string, range: DateRange, rule: PageScopeRule): Promise<Map<IsoDate, DayMetrics>> {
  const useAgg = await hasAggregates(siteId, "page");
  const from = useAgg ? Prisma.sql`"GscPageDay" WHERE "siteId" = ${siteId}${scopeAnd(rule)}` : rowSource(siteId, rule).from;
  const rows = await prisma.$queryRaw<Array<{ d: string; c: unknown; i: unknown; pw: unknown }>>`
    SELECT "date" AS d, SUM("clicks") AS c, SUM("impressions") AS i, SUM(${useAgg ? PW_AGG : PW_ROW}) AS pw
    FROM ${from} AND "date" >= ${range.from} AND "date" <= ${range.to}
    GROUP BY "date"`;
  return new Map(
    rows.map((r) => {
      const impressions = num(r.i);
      return [r.d, { date: r.d, clicks: num(r.c), impressions, position: impressions > 0 ? num(r.pw) / impressions : 0 }];
    }),
  );
}

/** Journées filtrées par la marque : GscQueryDay (propriété entière avec agrégats) sinon GscRow (+ portée), condition sur la requête. */
async function loadBrandDays(siteId: string, range: DateRange, rule: PageScopeRule | null, cond: Prisma.Sql): Promise<Map<IsoDate, DayMetrics>> {
  const useAgg = !rule && (await hasAggregates(siteId, "query"));
  const from = useAgg ? Prisma.sql`"GscQueryDay" WHERE "siteId" = ${siteId} AND ${cond}` : rowSource(siteId, rule, cond).from;
  const rows = await prisma.$queryRaw<Array<{ d: string; c: unknown; i: unknown; pw: unknown }>>`
    SELECT "date" AS d, SUM("clicks") AS c, SUM("impressions") AS i, SUM(${useAgg ? PW_AGG : PW_ROW}) AS pw
    FROM ${from} AND "date" >= ${range.from} AND "date" <= ${range.to}
    GROUP BY "date"`;
  return new Map(
    rows.map((r) => {
      const impressions = num(r.i);
      return [r.d, { date: r.d, clicks: num(r.c), impressions, position: impressions > 0 ? num(r.pw) / impressions : 0 }];
    }),
  );
}

/**
 * Vue d'ensemble : totaux (avec variation) et une série par indicateur. Propriété entière : lit uniquement `GscDay` (device = 'ALL').
 * Portée restreinte (SUBFOLDER / URL) : `GscDay` n'est pas filtrable par page, les totaux et séries viennent de `GscPageDay` filtré
 * (voir `loadScopedDays`) et `scopeRestricted` vaut true. Séries : un point par jour (jours manquants : 0 pour clics / impressions,
 * null pour ctr / position) ; `previous` aligné par rang, présent seulement avec comparaison. `bounds` reste celui de `GscDay`.
 */
export async function getGscOverview(siteId: string, period: ResolvedPeriod, opts: GscReadOptions = {}): Promise<GscOverview> {
  const rule = await resolveScopeRule(siteId, opts);
  const cond = brandCond(siteId, opts, period);
  const load = (range: DateRange) => (rule ? loadScopedDays(siteId, range, rule) : loadDays(siteId, range));
  /** Filtre de marque : UNE lecture sur les deux périodes (la condition de marque coûte le même prix par lecture), répartie par date. */
  const loadBoth = async (): Promise<[Map<IsoDate, DayMetrics>, Map<IsoDate, DayMetrics> | null]> => {
    const all = await loadBrandDays(siteId, periodSpan(period), rule, cond!);
    const within = (range: DateRange) => new Map([...all].filter(([d]) => d >= range.from && d <= range.to));
    return [within(period.current), period.previous ? within(period.previous) : null];
  };
  const [bounds, [cur, prev]] = await Promise.all([
    getGscBounds(siteId),
    cond ? loadBoth() : Promise.all([load(period.current), period.previous ? load(period.previous) : Promise.resolve(null)]),
  ]);
  const totals = overviewTotals(aggregateDays([...cur.values()]), prev && prev.size > 0 ? aggregateDays([...prev.values()]) : null);

  const series = {} as GscOverview["series"];
  for (const m of METRICS) {
    const s: GscTrendSeries = { id: m, label: METRIC_LABELS[m], points: fillDays(period.current, cur, m) };
    if (prev && period.previous) s.previous = fillDays(period.previous, prev, m);
    series[m] = s;
  }
  return { hasData: cur.size > 0, bounds, totals, series, scopeRestricted: rule !== null, ...brandFlag(cond) };
}

/** Somme conditionnelle sur une période (colonne ou produit de colonnes), 0 hors période. */
function sumIn(range: DateRange, expr: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`SUM(CASE WHEN "date" >= ${range.from} AND "date" <= ${range.to} THEN ${expr} ELSE 0 END)`;
}

/**
 * La période a-t-elle au moins une ligne dans la source ? Recherche d'index (LIMIT 1), instantanée.
 * Sert à ne pas payer les sommes de la période précédente quand elle est vide (cas courant : 12 mois sur un historique de 12 mois).
 */
async function hasRows(source: Source, range: DateRange): Promise<boolean> {
  const rows = await prisma.$queryRaw<unknown[]>`SELECT 1 AS x FROM ${source.from} AND "date" >= ${range.from} AND "date" <= ${range.to} LIMIT 1`;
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
 * lui faisait parcourir TOUT l'index en accès aléatoire sur de longues périodes ; on garde ainsi l'index (siteId, date, ...)
 * borné par la période.
 */
function groupExpr(col: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`${col} || ''`;
}

/**
 * Regroupement d'une lecture : sur une plage LARGE (plus de 120 jours) et une table à index couvrant ordonné par clé, la colonne nue
 * (le regroupement suit l'index couvrant : environ 0,6 à 0,9 s pour 12 mois de 1,46 M lignes au lieu de 2 à 3 s) ; sinon `col || ''`
 * (plage courte : l'index par date borne la lecture, alors que l'index couvrant par clé parcourrait tout l'historique).
 */
function groupFor(source: Source, col: Prisma.Sql, lo: string, hi: string): Prisma.Sql {
  const spanDays = (Date.parse(hi) - Date.parse(lo)) / 86_400_000;
  return source.keyCovered && spanDays > 120 ? col : groupExpr(col);
}

const COL_CLICKS = Prisma.sql`"clicks"`;
const COL_IMPR = Prisma.sql`"impressions"`;
const ONE = Prisma.sql`1`;

/**
 * Tableau par requête / page / pays / appareil sur la période courante, avec la période précédente attachée.
 * UNE passe SQL : sommes conditionnelles (courant, précédent), `total` par fenêtre `COUNT(*) OVER ()` (clés ayant des impressions
 * sur la période courante), tri clics, impressions, clé. Requête, page et pays lisent l'agrégat par jour correspondant
 * (`positionSum` à la place de position × impressions) quand le site en a, sinon `GscRow` : mêmes résultats. `device` lit `GscDay`
 * (lignes ≠ 'ALL'). Portée restreinte : voir `dimensionSource`.
 */
export async function getGscDimension(
  siteId: string,
  period: ResolvedPeriod,
  dimension: GscDimension,
  opts: { limit?: number } & GscReadOptions = {},
): Promise<GscDimensionResult> {
  const limit = Math.max(1, Math.floor(opts.limit ?? DEFAULT_DIMENSION_LIMIT));
  const rule = await resolveScopeRule(siteId, opts);
  const cond = brandCond(siteId, opts, period);
  const source = await dimensionSource(siteId, dimension, rule, cond);
  const col = DIMENSION_COLUMN[dimension];
  const cur = period.current;
  const prev = period.previous && (await hasRows(source, period.previous)) ? period.previous : null;
  const lo = prev && prev.from < cur.from ? prev.from : cur.from;
  const hi = prev && prev.to > cur.to ? prev.to : cur.to;
  const groupBy = groupFor(source, col, lo, hi);
  const zero = Prisma.sql`0`;
  // Sans période précédente le WHERE borne déjà la période courante : SUM simple (environ 25 % plus rapide que SUM(CASE ...)).
  const curSum = (expr: Prisma.Sql) => (prev ? sumIn(cur, expr) : Prisma.sql`SUM(${expr})`);
  const rows = await prisma.$queryRaw<PassRow[]>`
    SELECT ${col} AS k,
      ${curSum(COL_CLICKS)} AS c, ${curSum(COL_IMPR)} AS i, ${curSum(source.pw)} AS pw,
      ${prev ? sumIn(prev, COL_CLICKS) : zero} AS pc, ${prev ? sumIn(prev, COL_IMPR) : zero} AS pi,
      ${prev ? sumIn(prev, source.pw) : zero} AS ppw, ${prev ? sumIn(prev, ONE) : zero} AS pn,
      COUNT(*) OVER () AS total
    FROM ${source.from} AND "date" >= ${lo} AND "date" <= ${hi}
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
  return { dimension, rows: out, total, truncated: total > out.length, scopeRestricted: rule !== null, ...brandFlag(cond) };
}

/**
 * CTR par position : chaque ligne `GscRow` est rangée selon sa position moyenne arrondie (bornée à 1..20 ; 20 = « 20 et plus »).
 * Un seul GROUP BY. Ne renvoie que les positions ayant des impressions, triées par position. Reste sur `GscRow` (la répartition se
 * fait par ligne) ; portée restreinte : lignes filtrées par page. Le caractère restreint se lit par `getGscScopeRestricted`.
 */
export async function getGscCtrByPosition(siteId: string, period: ResolvedPeriod, opts: GscReadOptions = {}): Promise<GscCtrPoint[]> {
  const { from, to } = period.current;
  const source = rowSource(siteId, await resolveScopeRule(siteId, opts), brandCond(siteId, opts, period));
  const rows = await prisma.$queryRaw<Array<{ p: unknown; c: unknown; i: unknown }>>`
    SELECT MIN(20, MAX(1, CAST(ROUND("position") AS INTEGER))) AS p, SUM("clicks") AS c, SUM("impressions") AS i
    FROM ${source.from} AND "date" >= ${from} AND "date" <= ${to}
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
 * (union des clés des deux périodes). Vides sans période précédente. Mêmes sources que `getGscDimension` (agrégat par jour, à défaut GscRow).
 * UNE agrégation SQL (sommes conditionnelles) puis deux top-N (hausses, baisses) dans la même requête : seules `2 x limit` lignes remontent.
 */
export async function getGscMovers(
  siteId: string,
  period: ResolvedPeriod,
  dimension: "query" | "page",
  opts: { limit?: number } & GscReadOptions = {},
): Promise<GscMovers> {
  const rule = await resolveScopeRule(siteId, opts);
  const scopeRestricted = rule !== null;
  const cond = brandCond(siteId, opts, period);
  const source = await dimensionSource(siteId, dimension, rule, cond);
  // Sans période précédente (ou sans aucune donnée dessus) : pas de comparaison possible, donc ni hausses ni baisses.
  if (!period.previous || !(await hasRows(source, period.previous))) return { dimension, gains: [], losses: [], scopeRestricted, ...brandFlag(cond) };
  const limit = Math.max(1, Math.floor(opts.limit ?? DEFAULT_MOVERS_LIMIT));
  const col = DIMENSION_COLUMN[dimension];
  const cur = period.current;
  const prev = period.previous;
  const lo = prev.from < cur.from ? prev.from : cur.from;
  const hi = prev.to > cur.to ? prev.to : cur.to;
  const groupBy = groupFor(source, col, lo, hi);
  const rows = await prisma.$queryRaw<MoverRow[]>`
    WITH a AS MATERIALIZED (
      SELECT ${col} AS k, ${sumIn(cur, COL_CLICKS)} AS c, ${sumIn(prev, COL_CLICKS)} AS pc,
        ${sumIn(cur, COL_IMPR)} AS i, ${sumIn(cur, source.pw)} AS pw
      FROM ${source.from} AND "date" >= ${lo} AND "date" <= ${hi}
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
  return { dimension, gains: side(1), losses: side(2), scopeRestricted, ...brandFlag(cond) };
}

/** Part de la marque dans les clics. */
export interface GscBrandShare {
  brandClicks: number;
  /** Mêmes totaux que la vue d'ensemble « Tout » (anonymisées comprises pour une propriété entière). */
  totalClicks: number;
  /** brandClicks / totalClicks ; null sans terme exploitable ou sans clic. */
  share: number | null;
  /** Même part sur la période précédente ; null sans comparaison, sans donnée ou sans clic. */
  previousShare: number | null;
}

/** Clics de marque d'une période (GscQueryDay si propriété entière avec agrégats, sinon GscRow + portée). */
async function brandClicksIn(siteId: string, range: DateRange, rule: PageScopeRule | null, cond: Prisma.Sql): Promise<number> {
  const useAgg = !rule && (await hasAggregates(siteId, "query"));
  const from = useAgg ? Prisma.sql`"GscQueryDay" WHERE "siteId" = ${siteId} AND ${cond}` : rowSource(siteId, rule, cond).from;
  const rows = await prisma.$queryRaw<Array<{ c: unknown }>>`SELECT SUM("clicks") AS c FROM ${from} AND "date" >= ${range.from} AND "date" <= ${range.to}`;
  return num(rows[0]?.c);
}

/**
 * Part des clics de marque (indicateur « Part de la marque dans les clics »). Le total est celui de la vue d'ensemble « Tout » :
 * la part est donc un plancher quand Google anonymise des requêtes (leurs clics ne sont jamais comptés comme marque).
 */
export async function getGscBrandShare(
  siteId: string,
  period: ResolvedPeriod,
  terms: readonly string[],
  /** Clics « Tout » déjà lus (`overview.totals.clicks` de la vue d'ensemble sans filtre) : la vue d'ensemble n'est pas relue. */
  totals: { current: number | null; previous: number | null },
  opts: GscReadOptions = {},
): Promise<GscBrandShare> {
  const totalClicks = totals.current ?? 0;
  const prevTotal = totals.previous;
  // Aucun terme utilisable : sortie immédiate, aucune lecture.
  if (!terms.some((t) => foldBrandText(t).length >= BRAND_TERM_MIN_CHARS)) return { brandClicks: 0, totalClicks, share: null, previousShare: null };
  const rule = await resolveScopeRule(siteId, opts);
  const cond = brandSqlCondition(QUERY_COL, terms, "brand", siteId, periodSpan(period));
  const brandClicks = await brandClicksIn(siteId, period.current, rule, cond);
  const previousShare =
    period.previous && prevTotal != null && prevTotal > 0 ? Math.min(1, (await brandClicksIn(siteId, period.previous, rule, cond)) / prevTotal) : null;
  return { brandClicks, totalClicks, share: totalClicks > 0 ? Math.min(1, brandClicks / totalClicks) : null, previousShare };
}

const PAGE_IN_MAX = 1000;

/** Clics de marque par page (GscRow, portée respectée). Au plus 1000 pages interrogées ; page absente de la carte = aucun clic de marque. */
export async function getGscPageBrandClicks(
  siteId: string,
  period: ResolvedPeriod,
  terms: readonly string[],
  pages: readonly string[],
  opts: GscReadOptions = {},
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const list = [...new Set(pages)].slice(0, PAGE_IN_MAX);
  if (list.length === 0 || !terms.some((t) => foldBrandText(t).length >= BRAND_TERM_MIN_CHARS)) return out;
  const source = rowSource(siteId, await resolveScopeRule(siteId, opts), brandSqlCondition(QUERY_COL, terms, "brand", siteId, periodSpan(period)));
  const rows = await prisma.$queryRaw<Array<{ p: string; c: unknown }>>`
    SELECT "page" AS p, SUM("clicks") AS c
    FROM ${source.from} AND "date" >= ${period.current.from} AND "date" <= ${period.current.to} AND "page" IN (${Prisma.join(list)})
    GROUP BY "page"`;
  for (const r of rows) out.set(String(r.p), num(r.c));
  return out;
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
  heartbeatAt: Date | null;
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
    heartbeatAt: r.heartbeatAt ? r.heartbeatAt.toISOString() : null,
  };
}

/**
 * État de la collecte Search Console : dernière collecte, dernière réussie, en cours ?, historique repris ?
 * `running` : une collecte RUNNING / RETRYING VIVANTE (dernier signe de vie `heartbeatAt`, à défaut `startedAt`, de moins de
 * 30 minutes, voir `sync-liveness.ts`) ; une collecte périmée (processus mort) n'est pas « en cours ». `now` : pour les tests.
 */
export async function getGscSyncState(siteId: string, now: Date = new Date()): Promise<GscSyncState> {
  const base = { siteId, source: "GSC" as const, ...REAL_RUNS }; // sans les marqueurs de purge (purge.ts)
  const order = [{ startedAt: "desc" as const }, { id: "desc" as const }];
  const [latest, lastSuccess, active, backfill, purging] = await Promise.all([
    prisma.seoSyncRun.findFirst({ where: base, orderBy: order }),
    prisma.seoSyncRun.findFirst({ where: { ...base, status: "SUCCESS" }, orderBy: order }),
    prisma.seoSyncRun.findMany({ where: { ...base, status: { in: ["RUNNING", "RETRYING"] } }, select: { startedAt: true, heartbeatAt: true } }),
    prisma.seoSyncRun.findFirst({ where: { ...base, kind: "BACKFILL", status: "SUCCESS" }, select: { id: true } }),
    isPurgePending(siteId, "GSC"),
  ]);
  return {
    latest: latest ? toRunInfo(latest) : null,
    lastSuccess: lastSuccess ? toRunInfo(lastSuccess) : null,
    running: active.some((r) => isRunAlive(r, now)),
    backfillDone: backfill != null,
    purging,
  };
}
