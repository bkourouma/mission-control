/**
 * Évaluateur des alertes fondées sur Search Console : baisse de trafic (traffic_drop) et nouveaux mots-clés dans le top 10
 * (new_keywords). Lit des agrégats (jamais ligne à ligne) et ne modifie jamais la base. Règles : gsc-rules.ts.
 */
import { prisma } from "@/lib/db";
import { EMPTY_EVALUATION, type AlertCandidate, type EvalInput, type EvaluationResult } from "./eval-types";
import {
  TOP_POSITION,
  bucketClicksByWeek,
  evaluateTrafficDrop,
  findNewKeywords,
  lastCompleteGscWeek,
  newKeywordsContent,
  previousWeeks,
  trafficDropContent,
  trafficDropPersists,
  trafficWindowStart,
  type GscWeek,
  type QueryWeekStats,
} from "./gsc-rules";
import { newKeywordsKey, trafficDropKey } from "./types";

/** La semaine est-elle importée ? (une ligne « tous appareils » existe pour son dernier jour). */
async function weekIsImported(siteId: string, week: GscWeek): Promise<boolean> {
  const n = await prisma.gscDay.count({ where: { siteId, device: "ALL", date: week.weekEnd } });
  return n > 0;
}

async function evaluateTraffic(input: EvalInput, week: GscWeek): Promise<EvaluationResult> {
  const { site, settings } = input;
  const rows = await prisma.gscDay.groupBy({
    by: ["date"],
    where: { siteId: site.id, device: "ALL", date: { gte: trafficWindowStart(week.weekStart), lte: week.weekEnd } },
    _sum: { clicks: true },
  });
  const weekly = bucketClicksByWeek(
    rows.map((r) => ({ date: r.date, clicks: r._sum.clicks ?? 0 })),
    week.weekStart,
  );

  const candidates: AlertCandidate[] = [];
  const key = trafficDropKey({ siteId: site.id, weekStart: week.weekStart });
  const drop = evaluateTrafficDrop(weekly, settings);
  if (drop) {
    const { title, detail } = trafficDropContent(drop, week);
    candidates.push({ dedupKey: key, kind: "traffic_drop", subject: site.domain, title, detail, severity: drop.severity });
  }

  // Alertes d'autres semaines déjà ouvertes : gardées tant que la baisse persiste.
  const keepKeys = input.openAlerts
    .filter((a) => a.kind === "traffic_drop" && a.dedupKey !== key && trafficDropPersists(a.detail.before, weekly.current, settings.trafficDropPct))
    .map((a) => a.dedupKey);
  return { candidates, keepKeys };
}

type QueryRow = {
  query: string;
  curImpressions: bigint | number;
  curPositionSum: number;
  prevImpressions: bigint | number | null;
  prevPositionSum: number | null;
};

async function evaluateKeywords(input: EvalInput, week: GscWeek): Promise<EvaluationResult> {
  const { site, settings } = input;
  const prev = previousWeeks(week.weekStart, 1)[0];
  // Une passe SQL : sommes par requête sur les deux semaines ; seules les requêtes déjà dans le top 10 cette semaine sont
  // gardées (alias distincts des colonnes : SQLite préfère la colonne à l'alias dans HAVING ; marge de 1e-6 : la décision exacte est prise dans findNewKeywords).
  const rows = await prisma.$queryRaw<QueryRow[]>`
    SELECT "query" AS query,
           SUM(CASE WHEN "date" >= ${week.weekStart} AND "date" <= ${week.weekEnd} THEN "impressions" ELSE 0 END) AS curImpressions,
           SUM(CASE WHEN "date" >= ${week.weekStart} AND "date" <= ${week.weekEnd} THEN "positionSum" ELSE 0 END) AS curPositionSum,
           SUM(CASE WHEN "date" >= ${prev.weekStart} AND "date" <= ${prev.weekEnd} THEN "impressions" ELSE 0 END) AS prevImpressions,
           SUM(CASE WHEN "date" >= ${prev.weekStart} AND "date" <= ${prev.weekEnd} THEN "positionSum" ELSE 0 END) AS prevPositionSum
    FROM "GscQueryDay"
    WHERE "siteId" = ${site.id} AND "date" >= ${prev.weekStart} AND "date" <= ${week.weekEnd}
    GROUP BY "query"
    HAVING curImpressions > 0 AND curImpressions >= ${settings.newKeywordMinImpressions} AND curPositionSum <= ${TOP_POSITION} * curImpressions + 0.000001`;
  const stats: QueryWeekStats[] = rows.map((r) => ({
    query: r.query,
    impressions: Number(r.curImpressions),
    positionSum: Number(r.curPositionSum),
    prevImpressions: Number(r.prevImpressions ?? 0),
    prevPositionSum: Number(r.prevPositionSum ?? 0),
  }));
  const found = findNewKeywords(stats, settings.newKeywordMinImpressions);
  if (found.length === 0) return EMPTY_EVALUATION;
  const { title, detail } = newKeywordsContent(found, week);
  return {
    candidates: [{ dedupKey: newKeywordsKey({ siteId: site.id, weekStart: week.weekStart }), kind: "new_keywords", subject: site.domain, title, detail, severity: "info" }],
    keepKeys: [],
  };
}

/** Clés des alertes Search Console ouvertes dont l'interrupteur est allumé (gardées quand la semaine n'est pas importée). */
function keepOpenKeys(input: EvalInput): string[] {
  const { settings } = input;
  return input.openAlerts
    .filter((a) => (a.kind === "traffic_drop" && settings.trafficDrop) || (a.kind === "new_keywords" && settings.newKeywords))
    .map((a) => a.dedupKey);
}

/**
 * Évalue la baisse de trafic et les nouveaux mots-clés de la dernière semaine complète disponible. Rien n'est évalué si
 * les alertes sont éteintes ou si les données de cette semaine ne sont pas encore importées.
 */
export async function evaluateGscAlerts(input: EvalInput): Promise<EvaluationResult> {
  const { settings } = input;
  if (!settings.enabled || (!settings.trafficDrop && !settings.newKeywords)) return EMPTY_EVALUATION;
  const week = lastCompleteGscWeek(input.now);
  if (!(await weekIsImported(input.site.id, week))) {
    // Donnée pas encore importée : on ne sait pas si la situation a changé, donc les alertes ouvertes restent ouvertes
    // (une alerte n'est résolue que si la donnée est présente ET que la condition est fausse).
    return { candidates: [], keepKeys: keepOpenKeys(input) };
  }

  const results: EvaluationResult[] = [];
  if (settings.trafficDrop) results.push(await evaluateTraffic(input, week));
  if (settings.newKeywords) results.push(await evaluateKeywords(input, week));
  return { candidates: results.flatMap((r) => r.candidates), keepKeys: results.flatMap((r) => r.keepKeys) };
}
