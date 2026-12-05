/**
 * Analyse du trafic organique (serveur) : tableau croisé Search Console + GA4 par PAGE D'ARRIVÉE.
 *
 * Deux couches :
 *  1. logique PURE (`crossLandingPages`, `deriveGa4State`, `buildTrendSeries`) : fusion par clé normalisée, ratios, statut ;
 *  2. accès base (`resolveTrafficPeriod`, `loadTrafficReport`) : agrégation en SQL, jamais de ligne GscRow en mémoire,
 *     aucun appel réseau. La base (et l'environnement) sont importés à la demande : la logique pure se teste sans base.
 */
import { resolveMixedSourcePeriod, type DataEnd } from "@/lib/seo/data-end";
import { computeDelta, eachDay, GSC_LAG_DAYS, todayIso, type PeriodState } from "@/lib/seo/period";
import {
  TRAFFIC_MAX_ROWS,
  TRAFFIC_TOP_QUERIES,
  type Ga4RunInfo,
  type Ga4State,
  type Ga4Status,
  type LandingPageRow,
  type QueryShare,
  type TrafficKpis,
  type TrafficReport,
  type TrafficTrends,
} from "@/lib/seo/traffic-types";
import { isNotSetPage, normalizePageKey, pageDisplayPath } from "@/lib/seo/traffic-url";
import type { Prisma } from "@/generated/prisma/client";
import type { PageScopeRule } from "@/lib/seo/scope-filter";
import type { DateRange, IsoDate, ResolvedPeriod, SeoSyncKind, SiteScope, SeoSyncStatus, TrendPoint, TrendSeries } from "@/lib/seo/types";

// ── Croisement (pur) ─────────────────────────────────────────

/** Agrégat Search Console d'UNE adresse brute (URL complète) sur une période. */
export interface GscPageAgg {
  /** URL complète telle que Search Console la renvoie. */
  page: string;
  clicks: number;
  impressions: number;
  /** Somme de position × impressions (pour recombiner une position moyenne pondérée). */
  positionSum: number;
  /** Requêtes distinctes qui ont affiché cette adresse. */
  queryCount: number;
  /** Requêtes principales de cette adresse (par clics décroissants). */
  topQueries: QueryShare[];
  /**
   * Liste COMPLÈTE des requêtes de cette adresse (facultative). Quand plusieurs adresses brutes partagent une clé et qu'elles
   * la fournissent toutes, le nombre de requêtes distinctes et le classement sont exacts ; sinon ils sont approchés (voir `mergeGsc`).
   */
  queries?: QueryShare[];
}

/** Agrégat GA4 d'UN chemin sur une période. */
export interface Ga4PageAgg {
  landingPage: string;
  sessions: number;
  conversions: number;
}

export interface CrossInput {
  /** Période courante, Search Console. */
  gsc: GscPageAgg[];
  /** Période courante, GA4 ; null = GA4 indisponible pour ce site (sessions et conversions restent null). */
  ga4: Ga4PageAgg[] | null;
  /** Période précédente, Search Console ; null/absent = comparaison non demandée. */
  previousGsc?: GscPageAgg[] | null;
  /** Période précédente, GA4 ; absent avec comparaison demandée = aucune donnée (zéros). */
  previousGa4?: Ga4PageAgg[] | null;
}

export interface CrossResult {
  /** Tri par défaut : clics décroissants, puis sessions décroissantes, puis chemin. */
  rows: LandingPageRow[];
  /** Sessions GA4 sans page d'arrivée connue (« (not set) ») : pas de ligne, mais comptées dans les totaux. 0 sans GA4. */
  ga4NotSetSessions: number;
  ga4NotSetConversions: number;
}

interface MergedGsc {
  clicks: number;
  impressions: number;
  positionSum: number;
  queryCount: number;
  topQueries: QueryShare[];
  /** Variantes d'affichage (casse) → poids, et URL complète la plus cliquée. */
  variants: Map<string, { clicks: number; impressions: number }>;
  bestUrl: { url: string; clicks: number; impressions: number } | null;
}

interface MergedGa4 {
  sessions: number;
  conversions: number;
  variants: Map<string, number>;
}

const byClicksThenQuery = (a: QueryShare, b: QueryShare) => b.clicks - a.clicks || (a.query < b.query ? -1 : a.query > b.query ? 1 : 0);

/** Additionne les requêtes de plusieurs listes (même requête = clics additionnés). */
function sumQueries(lists: QueryShare[][]): QueryShare[] {
  const byQuery = new Map<string, number>();
  for (const list of lists) for (const q of list) byQuery.set(q.query, (byQuery.get(q.query) ?? 0) + q.clicks);
  return [...byQuery].map(([query, clicks]) => ({ query, clicks }));
}

/**
 * Regroupe les agrégats Search Console par clé normalisée. Plusieurs adresses brutes pour une même page
 * (http/https, www, barre finale, paramètres) sont ADDITIONNÉES : clics, impressions, somme position × impressions.
 * Requêtes : si toutes les adresses du groupe fournissent leur liste complète, on additionne par requête avant de compter
 * et de classer (exact) ; sinon on additionne ce qu'on a (requêtes principales) et on compte au mieux (approximation).
 */
function mergeGsc(list: GscPageAgg[]): Map<string, MergedGsc> {
  const groups = new Map<string, GscPageAgg[]>();
  for (const item of list) {
    const key = normalizePageKey(item.page);
    if (isNotSetPage(key)) continue;
    const g = groups.get(key);
    if (g) g.push(item);
    else groups.set(key, [item]);
  }
  const out = new Map<string, MergedGsc>();
  for (const [key, items] of groups) {
    const variants = new Map<string, { clicks: number; impressions: number }>();
    let clicks = 0;
    let impressions = 0;
    let positionSum = 0;
    let bestUrl: MergedGsc["bestUrl"] = null;
    for (const it of items) {
      clicks += it.clicks;
      impressions += it.impressions;
      positionSum += it.positionSum;
      const display = pageDisplayPath(it.page);
      const v = variants.get(display) ?? { clicks: 0, impressions: 0 };
      v.clicks += it.clicks;
      v.impressions += it.impressions;
      variants.set(display, v);
      if (!bestUrl || it.clicks > bestUrl.clicks || (it.clicks === bestUrl.clicks && it.impressions > bestUrl.impressions)) {
        bestUrl = { url: it.page, clicks: it.clicks, impressions: it.impressions };
      }
    }
    let queryCount: number;
    let ranked: QueryShare[];
    if (items.length === 1) {
      queryCount = items[0].queryCount;
      ranked = [...items[0].topQueries].sort(byClicksThenQuery);
    } else if (items.every((i) => i.queries)) {
      ranked = sumQueries(items.map((i) => i.queries!)).sort(byClicksThenQuery);
      queryCount = ranked.length;
    } else {
      ranked = sumQueries(items.map((i) => i.queries ?? i.topQueries)).sort(byClicksThenQuery);
      queryCount = Math.max(ranked.length, items.reduce((s, i) => s + i.queryCount, 0));
    }
    out.set(key, { clicks, impressions, positionSum, queryCount, topQueries: ranked.slice(0, TRAFFIC_TOP_QUERIES), variants, bestUrl });
  }
  return out;
}

/** Regroupe les agrégats GA4 par clé normalisée ; renvoie aussi les sessions « (not set) ». */
function mergeGa4(list: Ga4PageAgg[]): { map: Map<string, MergedGa4>; notSetSessions: number; notSetConversions: number } {
  const map = new Map<string, MergedGa4>();
  let notSetSessions = 0;
  let notSetConversions = 0;
  for (const item of list) {
    const key = normalizePageKey(item.landingPage);
    if (isNotSetPage(key)) {
      notSetSessions += item.sessions;
      notSetConversions += item.conversions;
      continue;
    }
    const m = map.get(key) ?? { sessions: 0, conversions: 0, variants: new Map<string, number>() };
    m.sessions += item.sessions;
    m.conversions += item.conversions;
    const display = pageDisplayPath(item.landingPage);
    m.variants.set(display, (m.variants.get(display) ?? 0) + item.sessions);
    map.set(key, m);
  }
  return { map, notSetSessions, notSetConversions };
}

/** Variante de casse la plus fréquente (clics + sessions, puis impressions, puis ordre alphabétique pour rester stable). */
function pickPath(key: string, gsc: MergedGsc | undefined, ga4: MergedGa4 | undefined): string {
  const score = new Map<string, [number, number]>();
  const add = (display: string, weight: number, tie: number) => {
    const s = score.get(display) ?? [0, 0];
    s[0] += weight;
    s[1] += tie;
    score.set(display, s);
  };
  if (gsc) for (const [d, v] of gsc.variants) add(d, v.clicks, v.impressions);
  if (ga4) for (const [d, sessions] of ga4.variants) add(d, sessions, 0);
  let best: string | null = null;
  let bestScore: [number, number] = [-1, -1];
  for (const [d, s] of score) {
    if (s[0] > bestScore[0] || (s[0] === bestScore[0] && (s[1] > bestScore[1] || (s[1] === bestScore[1] && best !== null && d < best)))) {
      best = d;
      bestScore = s;
    }
  }
  return best ?? key;
}

/**
 * Fusionne, par clé normalisée de page, Search Console et GA4 (période courante et, si demandée, précédente) en lignes du tableau.
 * - ctr = clics / impressions ; position = moyenne pondérée par les impressions (null sans impression) ;
 * - sessions / conversions = null pour toutes les lignes quand GA4 est indisponible, sinon 0 pour une page vue seulement par Search Console ;
 * - conversionRate = conversions / sessions (null sans GA4 ou sans session) ;
 * - une page présente seulement dans la période précédente reste listée (valeurs courantes à 0), pour repérer les pages perdues.
 */
export function crossLandingPages(input: CrossInput): CrossResult {
  const hasGa4 = input.ga4 !== null;
  const compare = input.previousGsc != null || input.previousGa4 != null;

  const curGsc = mergeGsc(input.gsc);
  const curGa4 = mergeGa4(input.ga4 ?? []);
  const prevGsc = mergeGsc(input.previousGsc ?? []);
  const prevGa4 = mergeGa4(hasGa4 ? (input.previousGa4 ?? []) : []);

  const keys = new Set<string>([...curGsc.keys(), ...curGa4.map.keys(), ...prevGsc.keys(), ...prevGa4.map.keys()]);
  const rows: LandingPageRow[] = [];
  for (const key of keys) {
    const g = curGsc.get(key);
    const a = curGa4.map.get(key);
    const pg = prevGsc.get(key);
    const pa = prevGa4.map.get(key);
    const current = g || a;
    const clicks = g?.clicks ?? 0;
    const impressions = g?.impressions ?? 0;
    const sessions = hasGa4 ? (a?.sessions ?? 0) : null;
    const conversions = hasGa4 ? (a?.conversions ?? 0) : null;
    rows.push({
      key,
      path: current ? pickPath(key, g, a) : pickPath(key, pg, pa),
      url: g?.bestUrl?.url ?? (g ? null : (pg?.bestUrl?.url ?? null)),
      queryCount: g?.queryCount ?? 0,
      topQueries: g?.topQueries ?? [],
      clicks,
      impressions,
      ctr: impressions > 0 ? clicks / impressions : 0,
      position: g && impressions > 0 ? g.positionSum / impressions : null,
      sessions,
      conversions,
      conversionRate: sessions !== null && conversions !== null && sessions > 0 ? conversions / sessions : null,
      previous: compare
        ? {
            clicks: pg?.clicks ?? 0,
            impressions: pg?.impressions ?? 0,
            sessions: hasGa4 ? (pa?.sessions ?? 0) : null,
            conversions: hasGa4 ? (pa?.conversions ?? 0) : null,
          }
        : null,
      inGsc: !!g,
      inGa4: !!a,
    });
  }
  rows.sort((x, y) => y.clicks - x.clicks || (y.sessions ?? 0) - (x.sessions ?? 0) || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return { rows, ga4NotSetSessions: curGa4.notSetSessions, ga4NotSetConversions: curGa4.notSetConversions };
}

/**
 * Classement LÉGER des clés de page (sans construire les lignes) : mêmes clés et même ordre que `crossLandingPages(input).rows`
 * (clics décroissants, sessions décroissantes, clé), mais seulement les clés, les clics et les sessions. Sert à retenir les
 * `maxRows` meilleures pages APRÈS fusion des adresses brutes, avant d'aller chercher requêtes et période précédente.
 */
export function rankLandingKeys(input: CrossInput): { keys: string[]; ga4NotSetSessions: number } {
  const hasGa4 = input.ga4 !== null;
  const stats = new Map<string, { clicks: number; sessions: number }>();
  const touch = (key: string) => {
    let s = stats.get(key);
    if (!s) {
      s = { clicks: 0, sessions: 0 };
      stats.set(key, s);
    }
    return s;
  };
  for (const item of input.gsc) {
    const key = normalizePageKey(item.page);
    if (!isNotSetPage(key)) touch(key).clicks += item.clicks;
  }
  let ga4NotSetSessions = 0;
  for (const item of input.ga4 ?? []) {
    const key = normalizePageKey(item.landingPage);
    if (isNotSetPage(key)) ga4NotSetSessions += item.sessions;
    else touch(key).sessions += item.sessions;
  }
  for (const item of input.previousGsc ?? []) {
    const key = normalizePageKey(item.page);
    if (!isNotSetPage(key)) touch(key);
  }
  if (hasGa4) {
    for (const item of input.previousGa4 ?? []) {
      const key = normalizePageKey(item.landingPage);
      if (!isNotSetPage(key)) touch(key);
    }
  }
  const keys = [...stats.keys()].sort((a, b) => {
    const x = stats.get(a)!;
    const y = stats.get(b)!;
    return y.clicks - x.clicks || y.sessions - x.sessions || (a < b ? -1 : a > b ? 1 : 0);
  });
  return { keys, ga4NotSetSessions };
}

/**
 * Retire la variation par ligne d'une source dont la période courante est incomplète (fenêtre incomplète contre fenêtre
 * complète : comparaison trompeuse). Ne change ni les lignes ni leur ordre : seules les valeurs précédentes de la source
 * concernée passent à null.
 */
export function maskIncompletePrevious(rows: LandingPageRow[], incomplete: { gsc: boolean; ga4: boolean }): LandingPageRow[] {
  if (!incomplete.gsc && !incomplete.ga4) return rows;
  return rows.map((row) =>
    row.previous
      ? {
          ...row,
          previous: {
            clicks: incomplete.gsc ? null : row.previous.clicks,
            impressions: incomplete.gsc ? null : row.previous.impressions,
            sessions: incomplete.ga4 ? null : row.previous.sessions,
            conversions: incomplete.ga4 ? null : row.previous.conversions,
          },
        }
      : row,
  );
}

// ── Courbes (pur) ────────────────────────────────────────────

/** Arrondit les bruits de flottants des sommes de conversions décimales. */
const clean = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Une courbe à une valeur par jour de la période (jours sans donnée à 0, pas de trous) ; `previous` = période précédente
 * alignée par rang. `byDate` peut contenir des jours hors période : ils sont ignorés.
 * `lastDay` = dernier jour importé de la source : aucun point n'est tracé après lui (un jour non encore livré n'est pas un
 * zéro). Un jour sans ligne AVANT `lastDay` reste un vrai 0.
 */
export function buildTrendSeries(
  id: string,
  label: string,
  current: DateRange,
  previous: DateRange | null,
  byDate: ReadonlyMap<IsoDate, number>,
  lastDay: IsoDate | null = null,
): TrendSeries {
  const toPoints = (range: DateRange): TrendPoint[] =>
    eachDay(range)
      .filter((date) => lastDay === null || date <= lastDay)
      .map((date) => ({ date, value: clean(byDate.get(date) ?? 0) }));
  const series: TrendSeries = { id, label, points: toPoints(current) };
  if (previous) series.previous = toPoints(previous);
  return series;
}

const sumOver = (byDate: ReadonlyMap<IsoDate, number>, range: DateRange): number => {
  let total = 0;
  for (const [date, value] of byDate) if (date >= range.from && date <= range.to) total += value;
  return clean(total);
};

// ── Statut GA4 (pur) ─────────────────────────────────────────

export interface Ga4StateInput {
  propertyId: string | null;
  hasCredentials: boolean;
  /** Dernière collecte GA4 du site (la plus récemment démarrée), ou null s'il n'y en a jamais eu. */
  lastRun: Pick<Ga4RunInfo, "kind" | "status"> | null;
  lastSuccessAt: string | null;
}

/**
 * État affiché dans le bandeau GA4. Priorité : pas de propriété → NOT_CONFIGURED ; pas de clé serveur → NO_CREDENTIALS ;
 * aucune collecte → PENDING ; FAILED / RETRYING d'après la dernière collecte ; reprise de l'historique en cours → BACKFILLING ;
 * sinon OK (une collecte quotidienne en cours sur un site déjà collecté reste OK ; sans succès antérieur, c'est PENDING).
 */
export function deriveGa4State(input: Ga4StateInput): Ga4State {
  if (!input.propertyId) return "NOT_CONFIGURED";
  if (!input.hasCredentials) return "NO_CREDENTIALS";
  const run = input.lastRun;
  if (!run) return "PENDING";
  if (run.status === "FAILED") return "FAILED";
  if (run.status === "RETRYING") return "RETRYING";
  if (run.kind === "BACKFILL" && run.status === "RUNNING") return "BACKFILLING";
  if (run.status === "RUNNING") return input.lastSuccessAt ? "OK" : "PENDING";
  return "OK";
}

// ── Accès base ───────────────────────────────────────────────

/** Les nombres qui reviennent de SQLite via $queryRaw peuvent être des bigint selon le type de la colonne. */
const num = (v: unknown): number => (typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : Number(v ?? 0));

async function getPrisma() {
  return (await import("@/lib/db")).prisma;
}

/** Dernier jour Search Console importé pour le site (tous appareils), sinon dernier jour d'une autre table Search Console ; null si vide. */
async function queryLastGscDay(siteId: string, source?: GscSource): Promise<IsoDate | null> {
  const prisma = await getPrisma();
  const day = await prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _max: { date: true } });
  if (day._max.date) return day._max.date;
  if (!source) return null;
  // `ORDER BY date DESC LIMIT 1` : SQLite parcourt l'index [siteId, date, …] à l'envers et s'arrête à la première ligne ; un
  // `MAX(date)` filtré par la portée perdrait l'optimisation MIN/MAX et lirait toutes les lignes du site.
  const rows = await prisma.$queryRaw<Array<{ date: string }>>`
    SELECT date FROM ${source.table} WHERE siteId = ${siteId} ${source.scope} ORDER BY date DESC LIMIT 1`;
  return rows[0]?.date ?? null;
}

/**
 * Dernier jour GA4 connu : le plus récent entre la dernière date écrite et la fin de plage de la dernière collecte réussie.
 * L'import n'écrit une ligne que pour les jours qui ont au moins une session organique, mais il réécrit toute la plage
 * (`ga4-import.ts` : `rangeTo` = dernière date importée) : un jour sans ligne avant `rangeTo` est un vrai zéro.
 * Sans aucune ligne GA4, GA4 n'est pas disponible : null.
 */
export function latestGa4Day(maxRowDate: IsoDate | null, lastOkRangeTo: IsoDate | null | undefined): IsoDate | null {
  if (!maxRowDate) return null;
  return lastOkRangeTo && lastOkRangeTo > maxRowDate ? lastOkRangeTo : maxRowDate;
}

/** Derniers jours déjà lus : `clicks` = GscDay seul (null : à chercher dans les autres tables), `ga4` = jour GA4 connu (null : aucune donnée GA4). */
export interface KnownLastDays {
  clicks: IsoDate | null;
  ga4: IsoDate | null;
}

export interface TrafficPeriodEnd {
  period: ResolvedPeriod;
  /** Fin théorique, dernier jour importé et fin retenue (voir `data-end.ts`) ; `capped` = la période a réellement été décalée. */
  dataEnd: DataEnd;
  /** Source dont le dernier jour importé a servi de fin ; null quand la période n'a pas été décalée ou qu'aucune donnée n'existe. */
  source: "GSC" | "GA4" | null;
  /** Derniers jours lus pour décider de la fin, réutilisables par `loadTrafficReport` (option `knownLastDays`). */
  lastDays: KnownLastDays;
}

/**
 * Période d'un écran SEO : fin = avant-hier à Los Angeles (retard de Search Console, même référence que les autres écrans),
 * ramenée au dernier jour Search Console importé (à défaut, au dernier jour GA4 ; sans aucune donnée, inchangée) SEULEMENT pour
 * un retard normal (`DATA_END_STALE_DAYS`). Au-delà, la collecte d'une source est arrêtée : la période garde sa fin théorique
 * (Umami et la source à jour ne reculent pas) et `loadTrafficReport` coupe seulement la courbe de la source arrêtée.
 * « Tout » = depuis la plus petite date présente en base pour le site (Ga4DailyPage, GscDay), sinon l'historique par défaut de 16 mois.
 */
export async function resolveTrafficPeriodWithEnd(siteId: string, state: PeriodState, now: Date = new Date()): Promise<TrafficPeriodEnd> {
  const prisma = await getPrisma();
  const [ga4, gsc, run] = await Promise.all([
    prisma.ga4DailyPage.aggregate({ where: { siteId }, _min: { date: true }, _max: { date: true } }),
    prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _max: { date: true } }),
    prisma.seoSyncRun.findFirst({ where: { siteId, source: "GA4", status: "SUCCESS" }, orderBy: { startedAt: "desc" }, select: { rangeTo: true } }),
  ]);
  let earliest: IsoDate | undefined;
  if (state.key === "all") {
    const anyGsc = await prisma.gscDay.aggregate({ where: { siteId }, _min: { date: true } });
    const dates = [ga4._min.date, anyGsc._min.date].filter((d): d is string => !!d);
    if (dates.length) earliest = dates.sort()[0];
  }
  const ga4Last = latestGa4Day(ga4._max.date, run?.rangeTo);
  const lastDays: KnownLastDays = { clicks: gsc._max.date ?? null, ga4: ga4Last };
  const input = { key: state.key, compare: state.compare, today: todayIso(now, "America/Los_Angeles"), lagDays: GSC_LAG_DAYS, earliest };
  const latest = lastDays.clicks ?? ga4Last;
  // Règle partagée (voir `resolveMixedSourcePeriod`) : retard normal = période décalée ; collecte arrêtée = fin théorique conservée.
  const { period, dataEnd, stale } = resolveMixedSourcePeriod({ ...input, latest });
  if (stale) return { period, dataEnd, source: null, lastDays };
  return { period, dataEnd, source: dataEnd.capped ? (lastDays.clicks ? "GSC" : "GA4") : null, lastDays };
}

/** Période d'un écran SEO, fin ramenée au dernier jour importé en cas de retard normal (voir `resolveTrafficPeriodWithEnd`). */
export async function resolveTrafficPeriod(siteId: string, state: PeriodState, now: Date = new Date()): Promise<ResolvedPeriod> {
  return (await resolveTrafficPeriodWithEnd(siteId, state, now)).period;
}

/**
 * Source des lignes « par page » de Search Console. Les écrans lisent l'agrégat `GscPageDay` (une ligne par page et par jour :
 * une centaine de fois moins de lignes que `GscRow`) ; un site qui n'a AUCUNE ligne d'agrégat (données importées avant leur
 * introduction, agrégats pas encore reconstruits) retombe sur `GscRow` : mêmes résultats, plus lent.
 */
interface GscSource {
  /** Table lue (identifiant écrit par le code, jamais une valeur extérieure). */
  table: Prisma.Sql;
  /** Agrégat de position : Σ (position × impressions), la position moyenne se recompose avec les impressions. */
  positionSum: Prisma.Sql;
  aggregated: boolean;
  /** Index [siteId, page, date] de la table lue (voir `withPageIndex`). */
  pageIndex: string;
  /** Condition de portée (`AND …`) sur les URL complètes, vide quand le site n'est pas restreint. */
  scope: Prisma.Sql;
}

async function resolveGscSource(siteId: string, rule: PageScopeRule | null): Promise<GscSource> {
  const { Prisma } = await import("@/generated/prisma/client");
  const { gscPageScopeSql } = await import("@/lib/seo/scope-filter");
  const prisma = await getPrisma();
  const aggregated = (await prisma.gscPageDay.findFirst({ where: { siteId }, select: { id: true } })) !== null;
  return {
    table: Prisma.raw(aggregated ? '"GscPageDay"' : '"GscRow"'),
    positionSum: Prisma.raw(aggregated ? 'SUM("positionSum")' : 'SUM("position" * "impressions")'),
    aggregated,
    pageIndex: aggregated ? "GscPageDay_siteId_page_date_clicks_impressions_positionSum_idx" : "GscRow_siteId_page_date_idx",
    scope: rule ? Prisma.sql`AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}` : Prisma.empty,
  };
}

/**
 * Index [siteId, page, date] de la table lue (GscPageDay, ou GscRow en repli). Sans indication, SQLite choisit l'index unique
 * [siteId, date, …] pour une plage de dates, puis regroupe les lignes dans un arbre temporaire et lit les lignes au hasard.
 * Mesuré au banc (1 M de lignes), GROUP BY page sur 12 mois : GscPageDay ~7 s sans indication contre ~0,8 s avec ; GscRow ~5,6 s
 * contre ~1 s pour 500 000 lignes. L'indication reste donc nécessaire sur les deux tables. Si l'index disparaissait (schéma
 * modifié), `withPageIndex` rejoue la requête sans l'indication : plus lent, mais jamais en erreur (test automatique pour les deux
 * index : `traffic.index.integration.test.ts`).
 */
async function withPageIndex<T>(source: GscSource, run: (hint: Prisma.Sql) => Promise<T>): Promise<T> {
  const { Prisma } = await import("@/generated/prisma/client");
  try {
    return await run(Prisma.raw(`INDEXED BY ${source.pageIndex}`));
  } catch (error) {
    if (!/no such index/i.test(String((error as Error)?.message ?? error))) throw error;
    return run(Prisma.empty);
  }
}

const ID_CHUNK = 500;

const chunks = <T>(list: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

/**
 * ÉTAPE 1 (période courante) : agrégat par PAGE SEULE sur [from, to] : clics, impressions, somme position × impressions.
 * Un seul GROUP BY page ; aucune requête n'est lue ici (voir `attachQueries`). Filtré par la portée du site.
 */
async function queryGscPageTotals(siteId: string, range: DateRange, source: GscSource): Promise<GscPageAgg[]> {
  const prisma = await getPrisma();
  const rows = await withPageIndex(source, (hint) =>
    prisma.$queryRaw<Array<{ page: string; c: unknown; i: unknown; p: unknown }>>`
      SELECT page, SUM(clicks) AS c, SUM(impressions) AS i, ${source.positionSum} AS p
      FROM ${source.table} ${hint}
      WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} ${source.scope}
      GROUP BY page`,
  );
  return rows.map((r) => ({ page: r.page, clicks: num(r.c), impressions: num(r.i), positionSum: num(r.p), queryCount: 0, topQueries: [] }));
}

/**
 * Période précédente, ÉTAPE 1 : seulement la liste des adresses présentes (lecture de l'index seule, sans toucher aux lignes).
 * Les clics et impressions ne sont lus qu'ensuite, pour les pages retenues (`fillPreviousTotals`). Filtrée par la portée du site.
 */
async function queryGscPageList(siteId: string, range: DateRange, source: GscSource): Promise<GscPageAgg[]> {
  const prisma = await getPrisma();
  const rows = await withPageIndex(source, (hint) =>
    prisma.$queryRaw<Array<{ page: string }>>`
      SELECT DISTINCT page FROM ${source.table} ${hint}
      WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} ${source.scope}`,
  );
  return rows.map((r) => ({ page: r.page, clicks: 0, impressions: 0, positionSum: 0, queryCount: 0, topQueries: [] }));
}

/**
 * Période précédente, ÉTAPE 3 : clics et impressions des SEULES adresses retenues (par paquets, requête ciblée page IN (…)).
 * Ces adresses viennent de `queryGscPageList`, déjà filtrée par la portée : inutile de la répéter ici.
 */
async function fillPreviousTotals(siteId: string, range: DateRange, items: GscPageAgg[], source: GscSource): Promise<void> {
  if (!items.length) return;
  const { Prisma } = await import("@/generated/prisma/client");
  const prisma = await getPrisma();
  const byPage = new Map(items.map((it) => [it.page, it]));
  for (const chunk of chunks([...byPage.keys()], ID_CHUNK)) {
    const rows = await prisma.$queryRaw<Array<{ page: string; c: unknown; i: unknown }>>`
      SELECT page, SUM(clicks) AS c, SUM(impressions) AS i
      FROM ${source.table}
      WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} AND page IN (${Prisma.join(chunk)})
      GROUP BY page`;
    for (const r of rows) {
      const it = byPage.get(r.page);
      if (it) {
        it.clicks = num(r.c);
        it.impressions = num(r.i);
      }
    }
  }
}

/**
 * ÉTAPE 2 : requêtes des SEULES adresses retenues (par paquets de 500, `page IN (…)`, jamais les autres pages du site).
 *  - adresse seule pour sa clé : nombre de requêtes distinctes (COUNT sur la fenêtre) et `TRAFFIC_TOP_QUERIES` premières
 *    (ROW_NUMBER), mêmes critères de tri qu'avant : clics, impressions décroissants, puis requête ;
 *  - clé regroupant PLUSIEURS adresses brutes (http/https, www, barre finale…) : liste complète des requêtes de ces adresses,
 *    afin que le nombre de requêtes distinctes reste exact (voir `mergeGsc`). `shared` désigne ces adresses.
 * Aucune approximation : les résultats sont identiques à ceux d'une agrégation (page, requête) sur tout le site.
 * Lit TOUJOURS GscRow (il n'y a pas d'agrégat page × requête). Les adresses retenues viennent des requêtes déjà filtrées par la
 * portée du site : inutile de la répéter ici. C'est l'étape la plus longue du rapport (lectures aléatoires dans GscRow : ~1,8 s
 * pour 5000 pages sur le banc de 1 M de lignes ; ~0,6 s avec un index couvrant, voir le banc `traffic.bench.integration.test.ts`).
 */
async function attachQueries(siteId: string, range: DateRange, retained: GscPageAgg[], shared: Set<GscPageAgg>): Promise<void> {
  const { Prisma } = await import("@/generated/prisma/client");
  const prisma = await getPrisma();
  const singleByPage = new Map(retained.filter((it) => !shared.has(it)).map((it) => [it.page, it]));
  for (const chunk of chunks([...singleByPage.keys()], ID_CHUNK)) {
    const rows = await prisma.$queryRaw<Array<{ page: string; query: string; c: unknown; i: unknown }>>`
      SELECT page, query, SUM(clicks) AS c, SUM(impressions) AS i
      FROM GscRow
      WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} AND page IN (${Prisma.join(chunk)})
      GROUP BY page, query`;
    const perPage = new Map<string, Array<{ query: string; clicks: number; impressions: number }>>();
    for (const r of rows) {
      const list = perPage.get(r.page);
      const entry = { query: r.query, clicks: num(r.c), impressions: num(r.i) };
      if (list) list.push(entry);
      else perPage.set(r.page, [entry]);
    }
    for (const [page, list] of perPage) {
      const agg = singleByPage.get(page);
      if (!agg) continue;
      list.sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions || (x.query < y.query ? -1 : x.query > y.query ? 1 : 0));
      agg.queryCount = list.length;
      agg.topQueries = list.slice(0, TRAFFIC_TOP_QUERIES).map((q) => ({ query: q.query, clicks: q.clicks }));
    }
  }
  const sharedByPage = new Map([...shared].map((it) => [it.page, it]));
  for (const chunk of chunks([...sharedByPage.keys()], ID_CHUNK)) {
    const rows = await prisma.$queryRaw<Array<{ page: string; query: string; c: unknown }>>`
      SELECT page, query, SUM(clicks) AS c
      FROM GscRow
      WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} AND page IN (${Prisma.join(chunk)})
      GROUP BY page, query`;
    for (const r of rows) {
      const agg = sharedByPage.get(r.page);
      if (agg) (agg.queries ??= []).push({ query: r.query, clicks: num(r.c) });
    }
  }
  // Une adresse partagée sans ligne (cas théorique) a une liste vide : le décompte reste exact.
  for (const s of shared) {
    s.queries ??= [];
    s.topQueries = [...s.queries].sort(byClicksThenQuery).slice(0, TRAFFIC_TOP_QUERIES);
    s.queryCount = s.queries.length;
  }
}

/** Regroupe des adresses brutes par clé normalisée (« (not set) » exclu). */
function groupByKey(list: GscPageAgg[]): Map<string, GscPageAgg[]> {
  const byKey = new Map<string, GscPageAgg[]>();
  for (const item of list) {
    const key = normalizePageKey(item.page);
    if (isNotSetPage(key)) continue;
    const g = byKey.get(key);
    if (g) g.push(item);
    else byKey.set(key, [item]);
  }
  return byKey;
}

/** Condition de portée (`AND …`) sur les chemins d'arrivée GA4 ; vide quand le site n'est pas restreint. */
async function ga4ScopeSql(rule: PageScopeRule | null): Promise<Prisma.Sql> {
  const { Prisma } = await import("@/generated/prisma/client");
  if (!rule) return Prisma.empty;
  const { landingPathScopeSql } = await import("@/lib/seo/scope-filter");
  return Prisma.sql`AND ${landingPathScopeSql(Prisma.sql`"landingPage"`, rule)}`;
}

async function queryGa4Pages(siteId: string, range: DateRange, rule: PageScopeRule | null): Promise<Ga4PageAgg[]> {
  const prisma = await getPrisma();
  const scope = await ga4ScopeSql(rule);
  const rows = await prisma.$queryRaw<Array<{ landingPage: string; s: unknown; cv: unknown }>>`
    SELECT landingPage, SUM(sessions) AS s, SUM(conversions) AS cv
    FROM Ga4DailyPage
    WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} ${scope}
    GROUP BY landingPage`;
  return rows.map((r) => ({ landingPage: r.landingPage, sessions: num(r.s), conversions: clean(num(r.cv)) }));
}

/** Sessions et conversions par jour sur [from, to] (période courante + précédente en une requête). */
async function queryGa4Days(siteId: string, range: DateRange, rule: PageScopeRule | null) {
  const prisma = await getPrisma();
  const scope = await ga4ScopeSql(rule);
  const rows = await prisma.$queryRaw<Array<{ date: string; s: unknown; cv: unknown }>>`
    SELECT date, SUM(sessions) AS s, SUM(conversions) AS cv
    FROM Ga4DailyPage
    WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} ${scope}
    GROUP BY date`;
  const sessions = new Map<IsoDate, number>();
  const conversions = new Map<IsoDate, number>();
  for (const r of rows) {
    sessions.set(r.date, num(r.s));
    conversions.set(r.date, num(r.cv));
  }
  return { sessions, conversions };
}

/**
 * Clics par jour. Site sans restriction de portée : agrégats journaliers (GscDay, device = 'ALL', exacts même pour les requêtes
 * anonymisées) ; à défaut, somme des pages par jour (GscPageDay, ou GscRow en repli). Site à portée restreinte (sous-dossier,
 * page) : GscDay n'est pas filtrable par page, la courbe est donc la somme des pages DE LA PORTÉE par jour. Hypothèse métier :
 * elle n'inclut pas les requêtes anonymisées par Google, qui n'ont pas de page (voir `TrafficReport.scopeRestricted`).
 * null si aucune source n'a de donnée sur l'intervalle.
 */
async function queryClickDays(siteId: string, range: DateRange, source: GscSource, restricted: boolean): Promise<Map<IsoDate, number> | null> {
  const prisma = await getPrisma();
  if (!restricted) {
    const days = await prisma.$queryRaw<Array<{ date: string; c: unknown }>>`
      SELECT date, clicks AS c FROM GscDay
      WHERE siteId = ${siteId} AND device = 'ALL' AND date >= ${range.from} AND date <= ${range.to}`;
    if (days.length) return new Map(days.map((d) => [d.date, num(d.c)]));
  }
  const rows = await prisma.$queryRaw<Array<{ date: string; c: unknown }>>`
    SELECT date, SUM(clicks) AS c FROM ${source.table}
    WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} ${source.scope}
    GROUP BY date`;
  return rows.length ? new Map(rows.map((d) => [d.date, num(d.c)])) : null;
}

/** Y a-t-il au moins une ligne Search Console (dans la portée du site) sur l'intervalle ? */
async function queryHasGscData(siteId: string, range: DateRange, source: GscSource): Promise<boolean> {
  const prisma = await getPrisma();
  const rows = await prisma.$queryRaw<Array<{ x: unknown }>>`
    SELECT 1 AS x FROM ${source.table}
    WHERE siteId = ${siteId} AND date >= ${range.from} AND date <= ${range.to} ${source.scope}
    LIMIT 1`;
  return rows.length > 0;
}

function hasGscCredentials(getEnv: () => { GSC_CREDENTIALS?: string }): boolean {
  try {
    return !!getEnv().GSC_CREDENTIALS?.trim();
  } catch {
    return false; // configuration invalide : on ne peut pas collecter
  }
}

async function loadGa4Status(siteId: string, propertyId: string | null, coveredFrom: IsoDate | null, coveredTo: IsoDate | null): Promise<{ status: Ga4Status; lastOkRangeTo: IsoDate | null }> {
  const prisma = await getPrisma();
  const { getEnv } = await import("@/lib/env");
  const { isPurgePending, REAL_RUNS } = await import("@/lib/seo/purge"); // à la demande, comme la base : la logique pure reste testable sans elle
  // Les marqueurs de purge (attempts = 0) ne sont pas des collectes : ils sont exclus du journal lu ici.
  const [last, lastOk, purging] = await Promise.all([
    prisma.seoSyncRun.findFirst({ where: { siteId, source: "GA4", ...REAL_RUNS }, orderBy: { startedAt: "desc" } }),
    prisma.seoSyncRun.findFirst({ where: { siteId, source: "GA4", status: "SUCCESS" }, orderBy: { startedAt: "desc" } }),
    isPurgePending(siteId, "GA4"),
  ]);
  const lastSuccessAt = lastOk ? (lastOk.finishedAt ?? lastOk.startedAt).toISOString() : null;
  const lastRun: Ga4RunInfo | null = last
    ? {
        kind: last.kind as SeoSyncKind,
        status: last.status as SeoSyncStatus,
        attempts: last.attempts,
        rowCount: last.rowCount,
        rangeFrom: last.rangeFrom,
        rangeTo: last.rangeTo,
        startedAt: last.startedAt.toISOString(),
        finishedAt: last.finishedAt ? last.finishedAt.toISOString() : null,
        error: last.error,
      }
    : null;
  return {
    status: {
      state: deriveGa4State({ propertyId, hasCredentials: hasGscCredentials(getEnv), lastRun, lastSuccessAt }),
      propertyId,
      lastSuccessAt,
      lastRun,
      coveredFrom: coveredFrom ?? lastOk?.rangeFrom ?? null,
      coveredTo: coveredTo ?? lastOk?.rangeTo ?? null,
      purging,
    },
    lastOkRangeTo: lastOk?.rangeTo ?? null,
  };
}

/**
 * Rapport de l'écran « Trafic » : ne lit QUE la base (aucun appel réseau). null si le site n'existe pas.
 * GA4 « disponible » = propriété renseignée ET au moins une ligne Ga4DailyPage : sinon sessions, conversions et leurs
 * courbes restent null (l'écran montre le bandeau d'état).
 */
export async function loadTrafficReport(
  siteId: string,
  period: ResolvedPeriod,
  options: { now?: Date; maxRows?: number; knownLastDays?: KnownLastDays } = {},
): Promise<TrafficReport | null> {
  const prisma = await getPrisma();
  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site) return null;

  const maxRows = Math.max(1, options.maxRows ?? TRAFFIC_MAX_ROWS);
  const cur = period.current;
  const prev = period.previous;
  const propertyId = site.ga4PropertyId?.trim() || null;

  const cover = await prisma.ga4DailyPage.aggregate({ where: { siteId }, _min: { date: true }, _max: { date: true } });
  const ga4Available = !!propertyId && cover._min.date !== null;
  const { status: ga4, lastOkRangeTo } = await loadGa4Status(siteId, propertyId, cover._min.date, cover._max.date);

  const hasGscProperty = !!site.gscProperty?.trim();

  // Portée du site : sous-dossier ou page = Search Console et GA4 filtrés ; domaine / sous-domaine (ou valeur inexploitable) = rien.
  const { pageScopeRule } = await import("@/lib/seo/scope-filter");
  const rule = pageScopeRule(site.scope as SiteScope, site.scopeValue);
  const source = await resolveGscSource(siteId, rule);
  const hasGscData = await queryHasGscData(siteId, cur, source);
  // Dernier jour importé par source : au-delà, un jour n'est pas « à 0 », il n'est pas encore livré.
  // Jours déjà lus par la résolution de la période (option `knownLastDays`) ; sinon lus ici.
  const known = options.knownLastDays;
  const lastClickDay = known?.clicks ?? (await queryLastGscDay(siteId, source));
  const lastGa4Day = ga4Available ? (known ? known.ga4 : latestGa4Day(cover._max.date, lastOkRangeTo)) : null;
  const clicksIncomplete = lastClickDay !== null && lastClickDay < cur.to;
  const ga4Incomplete = lastGa4Day !== null && lastGa4Day < cur.to;

  // Intervalle qui couvre période courante + précédente pour les courbes (une seule requête par source).
  const span: DateRange = { from: prev ? prev.from : cur.from, to: cur.to };

  // 1. Agrégats PAR PAGE (courante : totaux ; précédente : liste des adresses), GA4 et courbes.
  const [gsc, previousGsc, ga4Cur, ga4Prev, ga4Days, clickDays] = await Promise.all([
    queryGscPageTotals(siteId, cur, source),
    prev ? queryGscPageList(siteId, prev, source) : Promise.resolve(null),
    ga4Available ? queryGa4Pages(siteId, cur, rule) : Promise.resolve(null),
    ga4Available && prev ? queryGa4Pages(siteId, prev, rule) : Promise.resolve(null),
    ga4Available ? queryGa4Days(siteId, span, rule) : Promise.resolve(null),
    queryClickDays(siteId, span, source, rule !== null),
  ]);

  // 2. Classement APRÈS fusion des clés normalisées (le tri ne dépend que des clics, sessions et clé) : on retient les `maxRows`
  //    meilleures CLÉS, puis on ne lit requêtes et période précédente que pour les adresses brutes de ces clés.
  const ranking = rankLandingKeys({ gsc, ga4: ga4Cur, previousGsc, previousGa4: ga4Prev });
  const retainedKeys = new Set(ranking.keys.slice(0, maxRows));
  const keep = (list: GscPageAgg[]) => list.filter((it) => retainedKeys.has(normalizePageKey(it.page)));
  const retainedCur = keep(gsc);
  const shared = new Set<GscPageAgg>();
  for (const group of groupByKey(retainedCur).values()) if (group.length > 1) for (const it of group) shared.add(it);
  await Promise.all([attachQueries(siteId, cur, retainedCur, shared), prev && previousGsc ? fillPreviousTotals(siteId, prev, keep(previousGsc), source) : Promise.resolve()]);

  // 3. Fusion finale, limitée aux clés retenues (mêmes lignes, même ordre : le tri ne dépend ni des requêtes ni de la période
  //    précédente). Les sessions « (not set) » viennent du premier croisement, qui a vu toutes les lignes GA4.
  const inKeys = (key: string) => retainedKeys.has(normalizePageKey(key));
  const crossed = crossLandingPages({
    gsc: retainedCur,
    ga4: ga4Cur && ga4Cur.filter((g) => inKeys(g.landingPage)),
    previousGsc: previousGsc && keep(previousGsc),
    previousGa4: ga4Prev && ga4Prev.filter((g) => inKeys(g.landingPage)),
  });
  // Source arrêtée avant la fin de la période : pas de variation par ligne (fenêtre incomplète contre fenêtre complète).
  const rows = maskIncompletePrevious(crossed.rows, { gsc: clicksIncomplete, ga4: ga4Incomplete });

  // Courbes et indicateurs.
  const trends: TrafficTrends = {
    sessions: ga4Days ? buildTrendSeries("sessions", "Sessions", cur, prev, ga4Days.sessions, lastGa4Day) : null,
    conversions: ga4Days ? buildTrendSeries("conversions", "Conversions", cur, prev, ga4Days.conversions, lastGa4Day) : null,
    clicks: clickDays ? buildTrendSeries("clicks", "Clics", cur, prev, clickDays, lastClickDay) : null,
  };
  let kpis: TrafficKpis = { sessions: null, conversions: null, conversionRate: null, clicks: null };
  if (ga4Days) {
    const sessions = sumOver(ga4Days.sessions, cur);
    const conversions = sumOver(ga4Days.conversions, cur);
    // Fenêtre courante incomplète : on ne la compare pas à une fenêtre complète (variation retirée, total des jours disponibles).
    const prevSessions = prev && !ga4Incomplete ? sumOver(ga4Days.sessions, prev) : null;
    const prevConversions = prev && !ga4Incomplete ? sumOver(ga4Days.conversions, prev) : null;
    kpis = {
      ...kpis,
      sessions: computeDelta(sessions, prevSessions),
      conversions: computeDelta(conversions, prevConversions),
      conversionRate: computeDelta(sessions > 0 ? conversions / sessions : 0, prevSessions !== null && prevConversions !== null && prevSessions > 0 ? prevConversions / prevSessions : null),
    };
  }
  if (clickDays) kpis = { ...kpis, clicks: computeDelta(sumOver(clickDays, cur), prev && !clicksIncomplete ? sumOver(clickDays, prev) : null) };

  return {
    siteId: site.id,
    domain: site.domain,
    period,
    ga4,
    hasGscProperty,
    hasGscData,
    kpis,
    trends,
    rows: rows.slice(0, maxRows),
    totalPages: ranking.keys.length,
    truncated: ranking.keys.length > maxRows,
    ga4NotSetSessions: ga4Available ? ranking.ga4NotSetSessions : 0,
    scopeRestricted: rule !== null,
    lastDays: { clicks: lastClickDay, ga4: lastGa4Day },
  };
}
