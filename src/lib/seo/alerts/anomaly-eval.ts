/**
 * Évaluateur des variations inhabituelles du trafic (traffic_anomaly) : lit les clics et impressions quotidiens « tous
 * appareils » de Search Console (agrégat par jour, aucune écriture) et applique anomaly.ts. L'interrupteur « trafficDrop »
 * le gouverne (aucun interrupteur dédié).
 */
import { prisma } from "@/lib/db";
import { shiftDays } from "@/lib/seo/period";
import { anomalyExplanation, anomalySeverity, anomalyTitle, detectTrafficAnomalies, REFERENCE_WEEKS, type DailyPoint } from "./anomaly";
import { EMPTY_EVALUATION, type AlertCandidate, type EvalInput, type EvaluationResult } from "./eval-types";
import { lastGscDay } from "./gsc-rules";
import { trafficAnomalyKey } from "./types";

/** Une alerte ouverte d'un jour antérieur reste ouverte ce nombre de jours après son jour. */
export const ANOMALY_KEEP_DAYS = 7;
/** Au-delà de ce retard du dernier jour importé sur le dernier jour publiable, la donnée est jugée non à jour. */
const STALE_AFTER_DAYS = 7;
/** Jours lus avant le dernier jour publiable : 8 semaines de référence + 2 jours ignorés + marge. */
const WINDOW_DAYS = REFERENCE_WEEKS * 7 + 6;

/** Jour (AAAA-MM-JJ) encodé dans la clé `seo:traffic_anomaly:<site>:<jour>:<métrique>`. */
function dayOfKey(dedupKey: string): string | null {
  const parts = dedupKey.split(":");
  const day = parts[parts.length - 2];
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

export async function evaluateAnomalyAlerts(input: EvalInput): Promise<EvaluationResult> {
  const { site, settings, openAlerts, now } = input;
  if (!settings.enabled || !settings.trafficDrop) return EMPTY_EVALUATION;

  const today = now.toISOString().slice(0, 10);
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
  const rows = await prisma.gscDay.groupBy({
    by: ["date"],
    where: { siteId: site.id, device: "ALL", date: { gte: shiftDays(lastPublished, -WINDOW_DAYS), lte: lastPublished } },
    _sum: { clicks: true, impressions: true },
  });
  const series: DailyPoint[] = rows.map((r) => ({ date: r.date, clicks: r._sum.clicks ?? 0, impressions: r._sum.impressions ?? 0 }));
  const latest = series.reduce((m, p) => (p.date > m ? p.date : m), "");

  // Pas de donnée récente : on ne sait pas si la situation a changé, les alertes ouvertes restent ouvertes.
  if (!latest || latest < shiftDays(lastPublished, -STALE_AFTER_DAYS)) {
    return { candidates: [], keepKeys: open.map((a) => a.dedupKey) };
  }

  const candidates: AlertCandidate[] = detectTrafficAnomalies(series).map((f) => ({
    dedupKey: trafficAnomalyKey({ siteId: site.id, day: f.day, metric: f.metric }),
    kind: "traffic_anomaly",
    subject: site.domain,
    title: anomalyTitle(f),
    detail: { before: Math.round(f.median), after: f.value, unit: f.metric === "clicks" ? "clics" : "impressions", note: `${anomalyExplanation(f)}.` },
    severity: anomalySeverity(f),
  }));
  return { candidates, keepKeys: keepRecent(new Set(candidates.map((c) => c.dedupKey))) };
}
