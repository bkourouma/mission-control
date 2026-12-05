import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { eachDay } from "@/lib/seo/period";
import { OTHER_PAGES_PATH } from "@/lib/seo/web-vitals/api-types";
import { AI_BOT_NAMES, botDefinition, type BotFamily } from "./catalog";
import { BOT_DEFAULT_PERIOD, BOT_PERIODS, type BotDailySeries, type BotErrorRow, type BotMissedPage, type BotPageRow, type BotPeriodDays, type BotsDto, type BotStatusRow, type BotSummary } from "./types";

export * from "./types";
import { comparablePath, pathOfUrl } from "./path";
import { completedRange, isGroupedPath } from "./read-logic";

/** Valide le paramètre `jours` ; absent = 28. Autre valeur = 400. */
export function parseBotPeriod(raw: string | null | undefined): BotPeriodDays {
  if (raw === null || raw === undefined || raw === "") return BOT_DEFAULT_PERIOD;
  const n = Number(raw);
  if ((BOT_PERIODS as readonly number[]).includes(n)) return n as BotPeriodDays;
  throw new HttpError(400, "Période invalide : choisissez 7, 28 ou 90 jours.");
}

const TOP_PAGES = 25;
const TOP_ERRORS = 15;
const GSC_CANDIDATES = 300;
const MISSED_PAGES = 20;

const emptyDto = (days: BotPeriodDays, from: string, to: string, everHadData: boolean): BotsDto => ({
  days,
  range: { from, to },
  hasData: false,
  everHadData,
  totals: { hits: 0, aiHits: 0, searchHits: 0, otherHits: 0, errorHits: 0, errorShare: 0 },
  bots: [],
  daily: [],
  topAiPages: [],
  statuses: [],
  errorPages: [],
  missedPages: [],
  hasGscData: false,
  groupedDays: 0,
});

/** Passages des robots sur 7, 28 ou 90 jours pleins (UTC), jusqu'à hier : le jour en cours, incomplet, n'est pas compté. Lectures bornées ; tables vides = DTO vide. */
export async function readBots(siteId: string, days: BotPeriodDays, now = new Date()): Promise<BotsDto> {
  const { from, to } = completedRange(now, days);
  const base = { siteId, day: { gte: from, lte: to } };

  const [byBotDay, anyRow] = await Promise.all([
    prisma.seoBotVisitDay.groupBy({ by: ["bot", "day"], where: base, _sum: { hits: true } }),
    prisma.seoBotVisitDay.findFirst({ where: { siteId }, select: { id: true } }),
  ]);
  if (byBotDay.length === 0) {
    const gsc = await readMissedPages(siteId, from, to, new Set());
    return { ...emptyDto(days, from, to, anyRow !== null), missedPages: gsc.pages, hasGscData: gsc.hasData };
  }

  const [byBotStatus, byStatus, aiPaths, errorRows] = await Promise.all([
    prisma.seoBotVisitDay.groupBy({ by: ["bot", "status"], where: base, _sum: { hits: true } }),
    prisma.seoBotVisitDay.groupBy({ by: ["status"], where: base, _sum: { hits: true }, orderBy: { status: "asc" } }),
    prisma.seoBotVisitDay.groupBy({
      by: ["path"],
      where: { ...base, bot: { in: [...AI_BOT_NAMES] } },
      _sum: { hits: true },
      orderBy: { _sum: { hits: "desc" } },
      take: TOP_PAGES,
    }),
    prisma.seoBotVisitDay.groupBy({
      by: ["path", "status"],
      where: { ...base, status: { gte: 400 }, path: { not: OTHER_PAGES_PATH } },
      _sum: { hits: true },
      orderBy: { _sum: { hits: "desc" } },
      take: TOP_ERRORS,
    }),
  ]);

  const [aiPathBots, errorPathBots, lastDays] = await Promise.all([
    aiPaths.length
      ? prisma.seoBotVisitDay.groupBy({ by: ["path", "bot"], where: { ...base, bot: { in: [...AI_BOT_NAMES] }, path: { in: aiPaths.map((p) => p.path) } }, _sum: { hits: true } })
      : Promise.resolve([]),
    errorRows.length
      ? prisma.seoBotVisitDay.groupBy({ by: ["path", "status", "bot"], where: { ...base, status: { gte: 400 }, path: { in: errorRows.map((p) => p.path) } }, _sum: { hits: true } })
      : Promise.resolve([]),
    // « Dernier passage » : données réelles, jour en cours (UTC) compris, contrairement à la courbe et aux totaux.
    prisma.seoBotVisitDay.groupBy({ by: ["bot"], where: { siteId, day: { gte: from, lte: now.toISOString().slice(0, 10) } }, _max: { day: true } }),
  ]);

  const hitsOf = (row: { _sum: { hits: number | null } }) => row._sum.hits ?? 0;

  // Totaux, par robot.
  const perBot = new Map<string, { hits: number; errorHits: number }>();
  for (const row of byBotStatus) {
    const cur = perBot.get(row.bot) ?? { hits: 0, errorHits: 0 };
    cur.hits += hitsOf(row);
    if (row.status >= 400) cur.errorHits += hitsOf(row);
    perBot.set(row.bot, cur);
  }
  const lastDayOf = new Map(lastDays.map((r) => [r.bot, r._max.day] as const));
  const bots: BotSummary[] = [...perBot.entries()]
    .map(([bot, v]) => {
      const def = botDefinition(bot);
      return {
        bot,
        family: def?.family ?? ("autre" as BotFamily),
        publisher: def?.publisher ?? "",
        role: def?.role ?? "",
        hits: v.hits,
        errorHits: v.errorHits,
        lastDay: lastDayOf.get(bot) ?? null,
      };
    })
    .sort((a, b) => b.hits - a.hits || a.bot.localeCompare(b.bot));

  const totals = { hits: 0, aiHits: 0, searchHits: 0, otherHits: 0, errorHits: 0, errorShare: 0 };
  for (const b of bots) {
    totals.hits += b.hits;
    totals.errorHits += b.errorHits;
    if (b.family === "IA") totals.aiHits += b.hits;
    else if (b.family === "moteur de recherche") totals.searchHits += b.hits;
    else totals.otherHits += b.hits;
  }
  totals.errorShare = totals.hits > 0 ? totals.errorHits / totals.hits : 0;

  // Courbes : jours sans passage = 0, robots par total décroissant.
  const dates = eachDay({ from, to });
  const byBot = new Map<string, Map<string, number>>();
  for (const row of byBotDay) {
    const m = byBot.get(row.bot) ?? new Map<string, number>();
    m.set(row.day, hitsOf(row));
    byBot.set(row.bot, m);
  }
  const daily: BotDailySeries[] = bots.map((b) => ({
    bot: b.bot,
    points: dates.map((date) => ({ date, value: byBot.get(b.bot)?.get(date) ?? 0 })),
  }));

  const botsOf = (rows: { path: string; bot: string; status?: number }[], path: string, status?: number) =>
    [...new Set(rows.filter((r) => r.path === path && (status === undefined || r.status === status)).map((r) => r.bot))].sort();

  const topAiPages: BotPageRow[] = aiPaths.map((r) => ({ path: r.path, hits: hitsOf(r), bots: botsOf(aiPathBots, r.path), ...(isGroupedPath(r.path) ? { grouped: true } : {}) }));
  const errorPages: BotErrorRow[] = errorRows.map((r) => ({ path: r.path, status: r.status, hits: hitsOf(r), bots: botsOf(errorPathBots, r.path, r.status) }));
  const statuses: BotStatusRow[] = byStatus.map((r) => ({ status: r.status, hits: hitsOf(r), share: totals.hits > 0 ? hitsOf(r) / totals.hits : 0 }));

  const [missed, groupedDays] = await Promise.all([readMissedPages(siteId, from, to, null), readGroupedDays(siteId, from, to)]);
  return {
    days,
    range: { from, to },
    hasData: true,
    everHadData: true,
    totals,
    bots,
    daily,
    topAiPages,
    statuses,
    errorPages,
    missedPages: missed.pages,
    hasGscData: missed.hasData,
    groupedDays,
  };
}

/** Jours de la période (même plage et même filtrage « robots d'IA » que la liste des pages jamais lues) où des passages ont été regroupés sous « (autres pages) ». */
async function readGroupedDays(siteId: string, from: string, to: string): Promise<number> {
  const rows = await prisma.seoBotVisitDay.groupBy({
    by: ["day"],
    where: { siteId, day: { gte: from, lte: to }, bot: { in: [...AI_BOT_NAMES] }, path: OTHER_PAGES_PATH },
  });
  return rows.length;
}

/**
 * Pages les plus vues dans Search Console (clics, puis impressions) sans passage d'un robot IA sur la période.
 * `aiVisited` = null : calculé ici d'après la base ; sinon ensemble fourni (cas « aucun passage »).
 */
async function readMissedPages(
  siteId: string,
  from: string,
  to: string,
  aiVisited: Set<string> | null,
): Promise<{ pages: BotMissedPage[]; hasData: boolean }> {
  const gscRows = await prisma.gscPageDay.groupBy({
    by: ["page"],
    where: { siteId, date: { gte: from, lte: to } },
    _sum: { clicks: true, impressions: true },
    orderBy: [{ _sum: { clicks: "desc" } }, { _sum: { impressions: "desc" } }],
    take: GSC_CANDIDATES,
  });
  if (gscRows.length === 0) return { pages: [], hasData: false };

  // Plusieurs adresses (www, barre finale) peuvent donner le même chemin : on les additionne.
  const byPath = new Map<string, BotMissedPage>();
  for (const row of gscRows) {
    const path = pathOfUrl(row.page);
    if (!path) continue;
    const key = comparablePath(path);
    const cur = byPath.get(key) ?? { path, clicks: 0, impressions: 0 };
    cur.clicks += row._sum.clicks ?? 0;
    cur.impressions += row._sum.impressions ?? 0;
    byPath.set(key, cur);
  }

  let visited = aiVisited;
  if (!visited) {
    const candidates = [...byPath.values()].flatMap((p) => [p.path, p.path.length > 1 ? `${p.path.replace(/\/+$/, "")}/` : p.path]);
    const rows = await prisma.seoBotVisitDay.groupBy({
      by: ["path"],
      where: { siteId, day: { gte: from, lte: to }, bot: { in: [...AI_BOT_NAMES] }, path: { in: [...new Set(candidates)] } },
    });
    visited = new Set(rows.map((r) => comparablePath(r.path)));
  }
  const pages = [...byPath.entries()]
    .filter(([key, p]) => !visited.has(key) && (p.clicks > 0 || p.impressions > 0))
    .map(([, p]) => p)
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.path.localeCompare(b.path))
    .slice(0, MISSED_PAGES);
  return { pages, hasData: true };
}

