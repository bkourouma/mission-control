/**
 * Évaluateur des variations inhabituelles du trafic (traffic_anomaly) : lit les clics et impressions quotidiens « tous
 * appareils » de Search Console (agrégat par jour, aucune écriture) et applique anomaly.ts. L'interrupteur « trafficDrop »
 * le gouverne (aucun interrupteur dédié).
 *
 * Jour évalué : le dernier jour jugeable du site (`lastJudgeableDay`), c'est-à-dire le dernier jour présent, prolongé par
 * les jours que deux imports réussis ont demandés à Google sans rien recevoir alors qu'ils étaient publiés (chute à zéro). Les
 * jours Search Console sont ceux de Los Angeles, comme partout ailleurs (`lastGscDay`, gsc-import.ts).
 */
import { prisma } from "@/lib/db";
import { shiftDays, todayIso } from "@/lib/seo/period";
import { anomalyExplanation, anomalySeverity, anomalyTitle, detectTrafficAnomalies, lastJudgeableDay, REFERENCE_WEEKS, type DailyPoint } from "./anomaly";
import { EMPTY_EVALUATION, type AlertCandidate, type EvalInput, type EvaluationResult } from "./eval-types";
import { lastGscDay } from "./gsc-rules";
import { trafficAnomalyKey } from "./types";

/** Une alerte ouverte d'un jour antérieur reste ouverte ce nombre de jours après son jour. */
export const ANOMALY_KEEP_DAYS = 7;
/** Au-delà de ce retard du dernier jour jugeable sur le dernier jour publiable, la donnée est jugée non à jour. */
const STALE_AFTER_DAYS = 7;
/**
 * Jours lus avant le dernier jour publiable : 8 semaines de référence derrière un jour évalué qui peut avoir jusqu'à
 * STALE_AFTER_DAYS jours de retard, plus une marge. La 8e semaine de référence est donc toujours lue.
 */
const WINDOW_DAYS = REFERENCE_WEEKS * 7 + STALE_AFTER_DAYS + 2;
/** Imports réussis examinés pour prolonger la série au-delà du dernier jour présent. */
const MAX_RUNS = 30;

/** Jour (AAAA-MM-JJ) encodé dans la clé `seo:traffic_anomaly:<site>:<jour>:<métrique>`. */
function dayOfKey(dedupKey: string): string | null {
  const parts = dedupKey.split(":");
  const day = parts[parts.length - 2];
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

export async function evaluateAnomalyAlerts(input: EvalInput): Promise<EvaluationResult> {
  const { site, settings, openAlerts, now } = input;
  if (!settings.enabled || !settings.trafficDrop) return EMPTY_EVALUATION;

  // Jour courant de Search Console (Los Angeles) : les jours des clés le sont aussi.
  const today = todayIso(now, "America/Los_Angeles");
  const open = openAlerts.filter((a) => a.kind === "traffic_anomaly");
  const keepRecent = (except: ReadonlySet<string>): string[] =>
    open
      .filter((a) => {
        if (except.has(a.dedupKey)) return false;
        const day = dayOfKey(a.dedupKey);
        return day !== null && shiftDays(day, ANOMALY_KEEP_DAYS) >= today;
      })
      .map((a) => a.dedupKey);

  const lastPublished = lastGscDay(now);
  const windowStart = shiftDays(lastPublished, -WINDOW_DAYS);
  const [rows, first, runs, elsewhere] = await Promise.all([
    prisma.gscDay.groupBy({
      by: ["date"],
      where: { siteId: site.id, device: "ALL", date: { gte: windowStart, lte: lastPublished } },
      _sum: { clicks: true, impressions: true },
    }),
    prisma.gscDay.findFirst({ where: { siteId: site.id, device: "ALL" }, orderBy: { date: "asc" }, select: { date: true } }),
    prisma.seoSyncRun.findMany({
      where: { siteId: site.id, source: "GSC", status: "SUCCESS", rangeTo: { gte: windowStart } },
      orderBy: { startedAt: "desc" },
      take: MAX_RUNS,
      select: { rangeFrom: true, rangeTo: true, startedAt: true },
    }),
    // Preuve que Google a publié un jour : il est présent chez un autre site.
    prisma.gscDay.findFirst({
      where: { siteId: { not: site.id }, device: "ALL", date: { gte: windowStart, lte: lastPublished } },
      orderBy: { date: "desc" },
      select: { date: true },
    }),
  ]);
  const series: DailyPoint[] = rows.map((r) => ({ date: r.date, clicks: r._sum.clicks ?? 0, impressions: r._sum.impressions ?? 0 }));
  const latestPresent = series.reduce<string | null>((m, p) => (m === null || p.date > m ? p.date : m), null);
  const lastDay = lastJudgeableDay(latestPresent, runs, elsewhere?.date ?? null);

  // Pas de donnée récente : on ne sait pas si la situation a changé, les alertes ouvertes restent ouvertes.
  if (!lastDay || lastDay < shiftDays(lastPublished, -STALE_AFTER_DAYS)) {
    return { candidates: [], keepKeys: open.map((a) => a.dedupKey) };
  }

  const candidates: AlertCandidate[] = detectTrafficAnomalies(series, { firstDay: first?.date ?? null, lastDay, readFrom: windowStart }).map((f) => ({
    dedupKey: trafficAnomalyKey({ siteId: site.id, day: f.day, metric: f.metric }),
    kind: "traffic_anomaly",
    subject: site.domain,
    title: anomalyTitle(f),
    detail: { before: Math.round(f.median), after: f.value, unit: f.metric === "clicks" ? "clics" : "impressions", note: `${anomalyExplanation(f)}.` },
    severity: anomalySeverity(f),
  }));
  return { candidates, keepKeys: keepRecent(new Set(candidates.map((c) => c.dedupKey))) };
}
