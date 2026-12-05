/**
 * Lectures SQL des vues « À portée de main », « Cannibalisation » et « Contenus en déclin » (logique pure : `gsc-opportunities.ts`).
 * Toutes les lectures sont BORNÉES : agrégats GROUP BY, LIMIT, listes IN de taille limitée, paramètres liés uniquement.
 * Portée du site (`Site.scope`) : comme `gsc-queries.ts` (`resolveScopeRule` + `gscPageScopeSql`). Agrégats par jour (`positionSum`)
 * quand le site en a, repli sur `GscRow` sinon (mêmes résultats). Départage des égalités : ordre binaire.
 * `queryFilter` : condition SQL sur la colonne "query" (par exemple filtre marque / hors marque), ajoutée par AND.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  CANNIBAL_MIN_PAGES,
  CANNIBAL_MIN_QUERY_IMPRESSIONS,
  CANNIBAL_QUERY_READ_LIMIT,
  STRIKING_MAX_POSITION,
  STRIKING_MIN_IMPRESSIONS,
  STRIKING_MIN_POSITION,
  type QueryPageStat,
  type QueryStat,
} from "@/lib/seo/actions/generators-search";
import {
  buildCannibalList,
  buildDeclineList,
  buildStrikingList,
  DECLINE_RECENT_DAYS,
  declineWindows,
  isDeclining,
  parseCtrCurvePoints,
  type CannibalRow,
  type DeclineRow,
  type DeclineWindows,
  type PageWindowStats,
  type QueryLoss,
  type StrikingRow,
} from "@/lib/seo/gsc-opportunities";
import { resolveScopeRule } from "@/lib/seo/gsc-queries";
import { shiftDays } from "@/lib/seo/period";
import { gscPageScopeSql, type PageScopeRule } from "@/lib/seo/scope-filter";
import type { DateRange, IsoDate } from "@/lib/seo/types";

export const STRIKING_DEFAULT_LIMIT = 500;
export const PAGE_WINDOW_READ_LIMIT = 20_000;
export const DECLINE_DEFAULT_LIMIT = 50;
export const QUERY_LOSSES_MAX_PAGES = 50;
export const QUERY_LOSSES_PER_PAGE = 5;
/** Taille maximale d'une liste IN (bien sous la limite de paramètres de SQLite). */
const IN_CHUNK = 500;

const num = (v: unknown): number => (v == null ? 0 : Number(v));
const scopeAnd = (rule: PageScopeRule | null): Prisma.Sql => (rule ? Prisma.sql` AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}` : Prisma.empty);
const filterAnd = (f: Prisma.Sql | null | undefined): Prisma.Sql => (f ? Prisma.sql` AND (${f})` : Prisma.empty);
const inWindow = (r: DateRange): Prisma.Sql => Prisma.sql`"date" >= ${r.from} AND "date" <= ${r.to}`;
const sumIn = (r: DateRange, expr: Prisma.Sql): Prisma.Sql => Prisma.sql`SUM(CASE WHEN "date" >= ${r.from} AND "date" <= ${r.to} THEN ${expr} ELSE 0 END)`;

// ── Courbe de CTR ────────────────────────────────────────────

/** Courbe de CTR du site (appareil « all »), null si absente ou invalide. */
export async function loadCtrCurve(siteId: string): Promise<number[] | null> {
  const row = await prisma.seoCtrCurve.findUnique({ where: { siteId_device: { siteId, device: "all" } }, select: { points: true } });
  return parseCtrCurvePoints(row?.points);
}

// ── À portée de main ─────────────────────────────────────────

/** Page la plus vue (impressions) de chaque requête, dans la portée ; les requêtes sont lues par paquets bornés. */
async function loadMainPages(siteId: string, range: DateRange, queries: readonly string[], rule: PageScopeRule | null): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const best = new Map<string, number>();
  for (let i = 0; i < queries.length; i += IN_CHUNK) {
    const chunk = queries.slice(i, i + IN_CHUNK);
    const groups = await prisma.$queryRaw<{ query: string; page: string; impressions: unknown }[]>`
      SELECT "query" AS query, "page" AS page, SUM("impressions") AS impressions
      FROM "GscRow"
      WHERE "siteId" = ${siteId} AND ${inWindow(range)}${scopeAnd(rule)} AND "query" IN (${Prisma.join(chunk)})
      GROUP BY "query", "page"`;
    for (const g of groups) {
      const imp = num(g.impressions);
      const prev = best.get(g.query);
      if (prev === undefined || imp > prev || (imp === prev && g.page < (out.get(g.query) ?? ""))) {
        best.set(g.query, imp);
        out.set(g.query, g.page);
      }
    }
  }
  return out;
}

/**
 * Requêtes à portée de main : position moyenne 4 à 20, assez d'impressions (filtrées en SQL), les `limit` plus vues d'abord, puis
 * tri par gain. Propriété entière avec agrégats : GscQueryDay ; sinon GscRow (filtrée par la portée si elle est restreinte).
 */
export async function getStrikingDistance(
  siteId: string,
  range: DateRange,
  opts: { queryFilter?: Prisma.Sql | null; limit?: number; scopeRule?: PageScopeRule | null } = {},
): Promise<{ rows: StrikingRow[]; curveSource: "site" | "standard" }> {
  const limit = Math.max(1, Math.floor(opts.limit ?? STRIKING_DEFAULT_LIMIT));
  const rule = await resolveScopeRule(siteId, opts);
  const useAgg = !rule && (await prisma.gscQueryDay.findFirst({ where: { siteId }, select: { id: true } })) !== null;
  const from = useAgg ? Prisma.sql`"GscQueryDay"` : Prisma.sql`"GscRow"`;
  const pw = useAgg ? Prisma.sql`"positionSum"` : Prisma.sql`"position" * "impressions"`;
  const raw = await prisma.$queryRaw<{ query: string; c: unknown; i: unknown; pw: unknown }[]>`
    SELECT "query" AS query, SUM("clicks") AS c, SUM("impressions") AS i, SUM(${pw}) AS pw
    FROM ${from}
    WHERE "siteId" = ${siteId} AND ${inWindow(range)} AND "query" <> ''${useAgg ? Prisma.empty : scopeAnd(rule)}${filterAnd(opts.queryFilter)}
    GROUP BY "query"
    HAVING SUM("impressions") >= ${STRIKING_MIN_IMPRESSIONS}
      AND CAST(SUM(${pw}) AS REAL) / SUM("impressions") >= ${STRIKING_MIN_POSITION}
      AND CAST(SUM(${pw}) AS REAL) / SUM("impressions") <= ${STRIKING_MAX_POSITION}
    ORDER BY SUM("impressions") DESC, "query" ASC
    LIMIT ${limit}`;
  const stats: QueryStat[] = raw.map((r) => {
    const impressions = num(r.i);
    const clicks = num(r.c);
    return { query: r.query, clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position: impressions > 0 ? num(r.pw) / impressions : 0 };
  });
  const [curve, pages] = await Promise.all([
    loadCtrCurve(siteId),
    loadMainPages(siteId, range, stats.map((s) => s.query), rule),
  ]);
  return { rows: buildStrikingList(stats, pages, curve), curveSource: curve ? "site" : "standard" };
}

// ── Cannibalisation ──────────────────────────────────────────

/** Requêtes dont plusieurs pages se disputent la recherche (GscRow agrégée par requête et page ; les requêtes les plus vues seulement). */
export async function getCannibalization(
  siteId: string,
  range: DateRange,
  opts: { queryFilter?: Prisma.Sql | null; scopeRule?: PageScopeRule | null } = {},
): Promise<CannibalRow[]> {
  const rule = await resolveScopeRule(siteId, opts);
  const scope = scopeAnd(rule);
  const qf = filterAnd(opts.queryFilter);
  const raw = await prisma.$queryRaw<{ query: string; page: string; clicks: unknown; impressions: unknown; pw: unknown }[]>`
    SELECT "query" AS query, "page" AS page, SUM("clicks") AS clicks, SUM("impressions") AS impressions,
      SUM("position" * "impressions") AS pw
    FROM "GscRow"
    WHERE "siteId" = ${siteId} AND ${inWindow(range)}${scope}${qf}
      AND "query" IN (
        SELECT "query" FROM "GscRow"
        WHERE "siteId" = ${siteId} AND ${inWindow(range)}${scope}${qf}
        GROUP BY "query"
        HAVING COUNT(DISTINCT "page") >= ${CANNIBAL_MIN_PAGES} AND SUM("impressions") >= ${CANNIBAL_MIN_QUERY_IMPRESSIONS}
        ORDER BY SUM("impressions") DESC, "query" ASC
        LIMIT ${CANNIBAL_QUERY_READ_LIMIT}
      )
    GROUP BY "query", "page"`;
  const rows: QueryPageStat[] = raw.map((r) => ({
    query: r.query,
    page: r.page,
    clicks: num(r.clicks),
    impressions: num(r.impressions),
    positionSum: num(r.pw),
  }));
  return buildCannibalList(rows, rule);
}

// ── Contenus en déclin ───────────────────────────────────────

/**
 * Chiffres de chaque page sur les fenêtres (courante, précédente, année précédente si couverte, 28 derniers jours) en UNE passe,
 * triés par impressions totales décroissantes, `limit` pages (20 000 par défaut). GscPageDay (filtré par la portée) ; repli GscRow
 * si le site n'a aucun agrégat de page. Sert aussi à l'inventaire de contenu.
 */
export async function getPageWindowStats(
  siteId: string,
  windows: DeclineWindows,
  opts: { range28?: DateRange; limit?: number; scopeRule?: PageScopeRule | null } = {},
): Promise<PageWindowStats[]> {
  const limit = Math.max(1, Math.floor(opts.limit ?? PAGE_WINDOW_READ_LIMIT));
  const rule = await resolveScopeRule(siteId, opts);
  const { current, previous, yearAgo } = windows;
  const range28 = opts.range28 ?? { from: shiftDays(current.to, -(DECLINE_RECENT_DAYS - 1)), to: current.to };
  const useAgg = (await prisma.gscPageDay.findFirst({ where: { siteId }, select: { id: true } })) !== null;
  const from = useAgg ? Prisma.sql`"GscPageDay"` : Prisma.sql`"GscRow"`;
  const pw = useAgg ? Prisma.sql`"positionSum"` : Prisma.sql`"position" * "impressions"`;
  const C = Prisma.sql`"clicks"`;
  const I = Prisma.sql`"impressions"`;
  // Intervalles lus : précédent + courant (contigus ou non), année précédente, 28 jours (inclus dans les autres sauf réglage extérieur).
  const spans = [Prisma.sql`(${inWindow({ from: previous.from < current.from ? previous.from : current.from, to: current.to })})`];
  if (yearAgo) spans.push(Prisma.sql`(${inWindow(yearAgo)})`);
  if (range28.from < previous.from || range28.from > current.to) spans.push(Prisma.sql`(${inWindow(range28)})`);
  const raw = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT "page" AS page,
      ${sumIn(current, C)} AS c, ${sumIn(current, I)} AS i, ${sumIn(current, pw)} AS pw,
      ${sumIn(previous, C)} AS pc, ${sumIn(previous, I)} AS pi, ${sumIn(previous, pw)} AS ppw,
      ${yearAgo ? sumIn(yearAgo, C) : Prisma.sql`0`} AS yc,
      ${sumIn(range28, C)} AS c28, ${sumIn(range28, I)} AS i28, ${sumIn(range28, pw)} AS pw28,
      SUM(${I}) AS total
    FROM ${from}
    WHERE "siteId" = ${siteId} AND "page" <> ''${scopeAnd(rule)} AND (${Prisma.join(spans, " OR ")})
    GROUP BY "page"
    ORDER BY total DESC, "page" ASC
    LIMIT ${limit}`;
  const pos = (sum: unknown, impressions: number): number => (impressions > 0 ? num(sum) / impressions : 0);
  return raw.map((r) => {
    const impressions = num(r.i);
    const previousImpressions = num(r.pi);
    const impressions28 = num(r.i28);
    return {
      page: String(r.page),
      clicks: num(r.c),
      impressions,
      position: pos(r.pw, impressions),
      previousClicks: num(r.pc),
      previousImpressions,
      previousPosition: pos(r.ppw, previousImpressions),
      yearAgoClicks: yearAgo ? num(r.yc) : null,
      clicks28: num(r.c28),
      impressions28,
      position28: pos(r.pw28, impressions28),
    };
  });
}

/**
 * Requêtes qui ont perdu le plus de clics (fenêtre courante contre précédente) pour chaque page donnée (50 pages au plus),
 * `perPage` par page (5 par défaut), la plus grosse perte d'abord. GscRow, regroupée en SQL, fenêtre ROW_NUMBER par page.
 */
export async function getQueryLosses(
  siteId: string,
  windows: DeclineWindows,
  pages: readonly string[],
  perPage: number = QUERY_LOSSES_PER_PAGE,
): Promise<Map<string, QueryLoss[]>> {
  const out = new Map<string, QueryLoss[]>();
  const list = [...new Set(pages)].slice(0, QUERY_LOSSES_MAX_PAGES);
  if (list.length === 0) return out;
  const n = Math.max(1, Math.floor(perPage));
  const { current, previous } = windows;
  const raw = await prisma.$queryRaw<{ page: string; query: string; c: unknown; p: unknown }[]>`
    SELECT page, query, c, p FROM (
      SELECT page, query, c, p, ROW_NUMBER() OVER (PARTITION BY page ORDER BY (p - c) DESC, query ASC) AS rn FROM (
        SELECT "page" AS page, "query" AS query, ${sumIn(current, Prisma.sql`"clicks"`)} AS c, ${sumIn(previous, Prisma.sql`"clicks"`)} AS p
        FROM "GscRow"
        WHERE "siteId" = ${siteId} AND "page" IN (${Prisma.join(list)}) AND "query" <> ''
          AND "date" >= ${previous.from} AND "date" <= ${current.to}
        GROUP BY "page", "query"
        HAVING SUM(CASE WHEN "date" >= ${previous.from} AND "date" <= ${previous.to} THEN "clicks" ELSE 0 END)
             > SUM(CASE WHEN "date" >= ${current.from} AND "date" <= ${current.to} THEN "clicks" ELSE 0 END)
      )
    ) WHERE rn <= ${n}
    ORDER BY page ASC, rn ASC`;
  for (const r of raw) {
    const clicks = num(r.c);
    const previousClicks = num(r.p);
    const loss: QueryLoss = { query: r.query, clicks, previousClicks, delta: clicks - previousClicks };
    const l = out.get(r.page);
    if (l) l.push(loss);
    else out.set(r.page, [loss]);
  }
  return out;
}

/**
 * Pages en déclin : bornes depuis GscDay (device 'ALL'), `windows` null sans aucune donnée. `latest` permet de fixer le dernier jour
 * (sinon le dernier jour de données). Les `limit` (50) plus fortes pertes reçoivent leurs requêtes perdantes.
 */
export async function getDecliningPages(siteId: string, opts: { latest?: IsoDate; limit?: number } = {}): Promise<{ windows: DeclineWindows | null; rows: DeclineRow[] }> {
  const bounds = await prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _min: { date: true }, _max: { date: true } });
  const latest = opts.latest ?? bounds._max.date;
  if (!latest) return { windows: null, rows: [] };
  const windows = declineWindows(latest, bounds._min.date ?? null);
  const limit = Math.max(1, Math.floor(opts.limit ?? DECLINE_DEFAULT_LIMIT));
  const stats = await getPageWindowStats(siteId, windows);
  const top = buildDeclineList(stats.filter(isDeclining), new Map()).slice(0, limit);
  const losses = await getQueryLosses(siteId, windows, top.map((p) => p.page));
  return { windows, rows: top.map((p) => ({ ...p, losses: losses.get(p.page) ?? [] })) };
}
