/**
 * Rappels du suivi des mises en ligne (SeoReleaseCheckup), envoyés par WhatsApp quand un point J+7 ou J+28 est évalué.
 * Appelé par `collectSeoAlerts` ; l'envoi, le dédoublonnage par clé et les heures calmes restent ceux du moteur.
 * Lecture seule des données déjà en base : aucune dépense, aucun relevé demandé ici.
 *
 * La collecte n'écrit PAS `notified7At` / `notified28At` à l'envoi (un envoi échoué serait perdu) : elle commence par les
 * synchroniser avec le journal AlertLog en statut SENT.
 * Garde-fous contre l'avalanche : seules les évaluations récentes (au plus `MAX_AGE_DAYS` jours, et jamais avant l'activation
 * des alertes) sont rappelées, au plus `MAX_PER_SITE` par site et `MAX_PER_CALL` au total par appel, les plus anciennes d'abord. Le plafond
 * s'applique APRÈS avoir écarté les clés déjà envoyées ou abandonnées par le moteur.
 * La fenêtre est plus large que les 12 h du moteur : un point évalué pendant une panne WhatsApp reste rappelé jusqu'à
 * `MAX_AGE_DAYS` jours. Une mise en ligne annulée depuis n'est plus rappelée.
 * Aucune formulation causale : une variation est un repère temporel.
 */
import { prisma } from "@/lib/db";
import { MAX_ATTEMPTS } from "@/lib/alerts/retry";
import type { PendingAlert } from "@/lib/alerts/rules";
import { truncate } from "@/lib/email/text";
import { DEFAULT_SITE_ALERT_SETTINGS } from "@/lib/seo/alerts/types";
import { CORRELATION_NOTICE } from "@/lib/seo/annotations/types";
import { loadCancelledReleases } from "@/lib/seo/releases/detect";
import { RELEASE_HORIZONS, type ReleaseBaseline, type ReleaseHorizon, type ReleasePoint, type ReleaseResult } from "@/lib/seo/releases/types";

export const MAX_PER_SITE = 3;
export const MAX_PER_CALL = 5;
export const MAX_AGE_DAYS = 7;

/** Fenêtre des évaluations encore synchronisées avec le journal d'envoi. */
const SYNC_DAYS = 30;
const DAY_MS = 86_400_000;
/** Taille des paquets de clés lues dans AlertLog (reste loin de la limite de variables de SQLite). */
const KEY_CHUNK = 500;
const EVALUATED = ["DONE", "INSUFFICIENT"];

export const releaseReminderKey = (checkupId: string, horizon: ReleaseHorizon) => `seo:release:${checkupId}:${horizon}`;

const FIELDS = {
  7: { status: "status7", result: "result7", evaluatedAt: "evaluated7At", notifiedAt: "notified7At" },
  28: { status: "status28", result: "result28", evaluatedAt: "evaluated28At", notifiedAt: "notified28At" },
} as const;

/** Horizons évalués depuis `floor` et pas encore marqués notifiés. */
const unnotified = (floor: Date) =>
  RELEASE_HORIZONS.map((h) => ({ [FIELDS[h].status]: { in: EVALUATED }, [FIELDS[h].evaluatedAt]: { gte: floor }, [FIELDS[h].notifiedAt]: null }));

async function logsOf(keys: string[]) {
  const out: { dedupKey: string; status: string; attempts: number; updatedAt: Date }[] = [];
  for (let i = 0; i < keys.length; i += KEY_CHUNK) {
    out.push(
      ...(await prisma.alertLog.findMany({
        where: { dedupKey: { in: keys.slice(i, i + KEY_CHUNK) } },
        select: { dedupKey: true, status: true, attempts: true, updatedAt: true },
      })),
    );
  }
  return out;
}

/** Pose `notified7At` / `notified28At` quand le journal du moteur confirme l'envoi. */
async function syncNotified(now: Date): Promise<void> {
  const floor = new Date(now.getTime() - SYNC_DAYS * DAY_MS);
  const rows = await prisma.seoReleaseCheckup.findMany({ where: { OR: unnotified(floor) }, select: { id: true } });
  if (!rows.length) return;
  const targets = new Map(rows.flatMap((r) => RELEASE_HORIZONS.map((h) => [releaseReminderKey(r.id, h), { id: r.id, horizon: h }] as const)));
  for (const log of await logsOf([...targets.keys()])) {
    const target = targets.get(log.dedupKey);
    if (log.status !== "SENT" || !target) continue;
    const field = FIELDS[target.horizon].notifiedAt;
    await prisma.seoReleaseCheckup.updateMany({ where: { id: target.id, [field]: null }, data: { [field]: log.updatedAt } });
  }
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Rang comparable : hors du top 100 (null) se place après toute position. */
const rank = (p: ReleasePoint) => p.position ?? Number.POSITIVE_INFINITY;
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Résumé des positions : référence à la mise en ligne comparée au relevé de l'échéance. */
export function releaseSummary(status: string, baselineRaw: string, resultRaw: string | null): string {
  const baseline = parseJson<ReleaseBaseline>(baselineRaw);
  if (status === "INSUFFICIENT") {
    return (baseline?.entries ?? []).some((e) => e.point)
      ? "Données insuffisantes : aucun relevé assez récent."
      : "Données insuffisantes : aucune position de référence avant la mise en ligne.";
  }
  const result = parseJson<ReleaseResult>(resultRaw);
  const before = new Map((baseline?.entries ?? []).map((e) => [`${e.keywordId}|${e.device}|${e.locationCode}`, e.point]));
  let up = 0;
  let down = 0;
  let stable = 0;
  let suspect = 0;
  for (const e of result?.entries ?? []) {
    const ref = before.get(`${e.keywordId}|${e.device}|${e.locationCode}`);
    if (e.removed || !ref || !e.after) continue;
    if (ref.suspect || e.after.suspect) suspect++;
    else if (rank(e.after) < rank(ref)) up++;
    else if (rank(e.after) > rank(ref)) down++;
    else stable++;
  }
  if (up + down + stable + suspect === 0) return "Positions : aucune comparaison possible avec la référence.";
  const parts = [];
  if (up + down + stable > 0) parts.push(`${plural(up, "position", "positions")} en hausse, ${down} en baisse, ${plural(stable, "stable", "stables")}`);
  if (suspect > 0) parts.push(`${plural(suspect, "position", "positions")} à confirmer`);
  return `${parts.join(" ; ")}.`;
}

/**
 * `enabledSince` : activation des alertes ; une évaluation antérieure n'est pas rappelée. À défaut, la fenêtre du moteur (`since`)
 * s'applique.
 */
export async function collectReleaseCheckupReminders(ctx: { now: Date; appUrl: string; since?: Date; enabledSince?: Date | null }): Promise<PendingAlert[]> {
  await syncNotified(ctx.now);

  const lower = ctx.enabledSince ?? ctx.since;
  const floor = new Date(Math.max(lower?.getTime() ?? 0, ctx.now.getTime() - MAX_AGE_DAYS * DAY_MS));
  const rows = await prisma.seoReleaseCheckup.findMany({
    where: { site: { archivedAt: null }, OR: unnotified(floor) },
    include: { site: { select: { name: true, alertSettings: { select: { enabled: true } } } } },
  });

  const cancelled = await loadCancelledReleases(rows);
  const candidates = rows
    .filter((r) => (r.site.alertSettings ?? DEFAULT_SITE_ALERT_SETTINGS).enabled && !cancelled.has(`${r.siteId} ${r.ref}`))
    .flatMap((row) =>
      RELEASE_HORIZONS.flatMap((horizon) => {
        const f = FIELDS[horizon];
        const evaluatedAt = row[f.evaluatedAt];
        if (!EVALUATED.includes(row[f.status]) || !evaluatedAt || evaluatedAt < floor || row[f.notifiedAt]) return [];
        return [{ row, horizon, evaluatedAt, key: releaseReminderKey(row.id, horizon) }];
      }),
    )
    .sort((a, b) => a.evaluatedAt.getTime() - b.evaluatedAt.getTime() || a.key.localeCompare(b.key));

  const done = new Set(
    (await logsOf(candidates.map((c) => c.key))).filter((l) => l.status === "SENT" || l.attempts >= MAX_ATTEMPTS).map((l) => l.dedupKey),
  );

  const appUrl = ctx.appUrl.replace(/\/+$/, "");
  const perSite = new Map<string, number>();
  const out: PendingAlert[] = [];
  for (const { row, horizon, key } of candidates) {
    if (out.length >= MAX_PER_CALL) break;
    const count = perSite.get(row.siteId) ?? 0;
    if (done.has(key) || count >= MAX_PER_SITE) continue;
    perSite.set(row.siteId, count + 1);
    const f = FIELDS[horizon];
    out.push({
      key,
      kind: "seo",
      text: [
        `Point J+${horizon} — ${truncate(row.site.name, 40)} : « ${truncate(row.title.replace(/\s+/g, " ").trim(), 80)} »`,
        releaseSummary(row[f.status], row.baseline, row[f.result]),
        CORRELATION_NOTICE,
        `${appUrl}/seo/${row.siteId}/positions/vue-ensemble`,
      ].join("\n"),
    });
  }
  return out;
}
