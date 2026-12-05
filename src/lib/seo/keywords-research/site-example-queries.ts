import { prisma } from "@/lib/db";
import { MAX_KEYWORD_LENGTH, normalizeKeyword } from "./types";

/** Nombre de requêtes proposées à l'état vide de l'explorateur. */
export const SITE_EXAMPLE_COUNT = 3;
/** Fenêtre Search Console, en jours, terminant au dernier jour présent pour le site. */
const WINDOW_DAYS = 28;
/** Lignes lues avant déduplication (marge pour les requêtes qui ne diffèrent que par la casse ou les espaces). */
const READ_LIMIT = 100;

/** Requêtes anonymisées ou vides : jamais proposées. */
function usable(query: string): boolean {
  return query.length > 0 && query.length <= MAX_KEYWORD_LENGTH && !/^\(?anonymi[sz]ed( query)?\)?$/.test(query);
}

/** Premier jour de la fenêtre : `lastDay` (AAAA-MM-JJ) moins 27 jours. */
function windowStart(lastDay: string): string {
  const d = new Date(`${lastDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (WINDOW_DAYS - 1));
  return d.toISOString().slice(0, 10);
}

/** Les requêtes les plus affichées (impressions) sur 28 jours, dédupliquées. Lecture seule, aucun appel externe. */
async function topSearchConsoleQueries(siteId: string): Promise<string[]> {
  const last = await prisma.gscQueryDay.aggregate({ where: { siteId }, _max: { date: true } });
  const lastDay = last._max.date;
  if (!lastDay) return [];
  const rows = await prisma.gscQueryDay.groupBy({
    by: ["query"],
    where: { siteId, date: { gte: windowStart(lastDay), lte: lastDay } },
    _sum: { impressions: true },
    orderBy: { _sum: { impressions: "desc" } },
    take: READ_LIMIT,
  });
  const totals = new Map<string, number>();
  for (const row of rows) {
    const query = normalizeKeyword(row.query);
    if (!usable(query)) continue;
    totals.set(query, (totals.get(query) ?? 0) + (row._sum.impressions ?? 0));
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([query]) => query);
}

/** Mots-clés suivis du site (statut TRACKED), les plus anciens d'abord. */
async function trackedKeywords(siteId: string): Promise<string[]> {
  const rows = await prisma.seoKeyword.findMany({
    where: { status: "TRACKED", OR: [{ seoSiteId: siteId }, { siteId }] },
    orderBy: [{ createdAt: "asc" }, { query: "asc" }],
    select: { query: true },
    take: READ_LIMIT,
  });
  return rows.map((row) => normalizeKeyword(row.query)).filter(usable);
}

/**
 * Requêtes réelles du site à proposer à l'état vide de l'explorateur : d'abord Search Console (impressions sur 28 jours),
 * complétées par les mots-clés suivis ; tableau vide s'il n'y a aucune donnée (l'écran affiche alors ses exemples génériques).
 */
export async function loadSiteExampleQueries(siteId: string, count: number = SITE_EXAMPLE_COUNT): Promise<string[]> {
  const out: string[] = [];
  const add = (list: string[]) => {
    for (const query of list) if (out.length < count && !out.includes(query)) out.push(query);
  };
  add(await topSearchConsoleQueries(siteId));
  if (out.length < count) add(await trackedKeywords(siteId));
  return out;
}
