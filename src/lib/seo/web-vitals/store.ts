/**
 * Écriture et lecture de `SeoWebVitalDay` (une ligne par site, jour UTC, page, appareil, métrique).
 *
 * Écriture d'une mesure : lecture de la case, calcul PUR (applySample), puis mise à jour CONDITIONNELLE « seulement si
 * `samples` n'a pas bougé » (comparer-et-échanger). Si une autre requête est passée entre-temps, on relit et on recommence
 * (MAX_CAS_ATTEMPTS fois). Les compteurs ne sont donc jamais perdus ; après les essais, repli : incréments atomiques des seuls
 * compteurs (le p75 de cette mesure est alors ignoré, sa note reste exacte via les compteurs à la lecture).
 *
 * Plafond de pages distinctes par site et par jour (WEB_VITALS_MAX_PATHS_PER_DAY) : la clé est publique, n'importe qui pourrait
 * envoyer des chemins inventés. Une page encore inconnue ce jour-là, une fois le plafond atteint, est enregistrée sous
 * OTHER_PAGES_PATH. Plafond « souple » : deux nouvelles pages arrivant au même instant peuvent le dépasser de quelques unités.
 * Volume maximal par site et par jour : (plafond + 1) pages × 3 appareils × 5 métriques lignes.
 */
import { prisma } from "@/lib/db";
import { OTHER_PAGES_PATH, WEB_VITALS_MAX_PATHS_PER_DAY, WEB_VITALS_TOP_PAGES, type WebVitalsPeriod, type WebVitalsSummaryDto } from "./api-types";
import { isVitalDevice, isVitalMetric, type VitalDevice, type VitalMetric } from "./metrics";
import { applySample, ratingCounter } from "./p75";
import type { VitalsBeacon } from "./payload";
import { buildVitalsSummary, utcDay, vitalsPeriodRange, type DayDeviceCell, type PageCell } from "./summary";

export const MAX_CAS_ATTEMPTS = 5;

const isUniqueViolation = (err: unknown): boolean => (err as { code?: string } | null)?.code === "P2002";

interface CellKey {
  siteId: string;
  day: string;
  path: string;
  device: VitalDevice;
  metric: VitalMetric;
}

/** Chemin réellement enregistré : le chemin tel quel s'il est déjà connu ce jour-là ou sous le plafond, OTHER_PAGES_PATH sinon. */
export async function resolveStoredPath(siteId: string, day: string, path: string, maxPaths = WEB_VITALS_MAX_PATHS_PER_DAY): Promise<string> {
  const known = await prisma.seoWebVitalDay.findFirst({ where: { siteId, day, path }, select: { id: true } });
  if (known) return path;
  const [row] = await prisma.$queryRaw<{ n: bigint | number }[]>`
    SELECT COUNT(DISTINCT "path") AS n FROM "SeoWebVitalDay"
    WHERE "siteId" = ${siteId} AND "day" = ${day} AND "path" <> ${OTHER_PAGES_PATH}`;
  return Number(row?.n ?? 0) >= maxPaths ? OTHER_PAGES_PATH : path;
}

/** Ajoute une mesure à sa case (création ou mise à jour), sans perte de compteur en cas d'écritures simultanées. */
export async function addVitalSample(key: CellKey, value: number): Promise<void> {
  const unique = { siteId_day_path_device_metric: key };
  const field = ratingCounter(key.metric, value);
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const row = await prisma.seoWebVitalDay.findUnique({
      where: unique,
      select: { id: true, p75: true, samples: true, goodCount: true, needsImprovementCount: true, poorCount: true },
    });
    if (!row) {
      try {
        await prisma.seoWebVitalDay.create({ data: { ...key, ...applySample(key.metric, null, value) } });
        return;
      } catch (err) {
        if (isUniqueViolation(err)) continue; // créée entre-temps par une autre requête : on relit
        throw err;
      }
    }
    const next = applySample(key.metric, row, value);
    const done = await prisma.seoWebVitalDay.updateMany({
      where: { id: row.id, samples: row.samples },
      data: { p75: next.p75, samples: { increment: 1 }, [field]: { increment: 1 } },
    });
    if (done.count === 1) return;
  }
  await prisma.seoWebVitalDay.updateMany({ where: key, data: { samples: { increment: 1 }, [field]: { increment: 1 } } });
}

/** Enregistre un envoi validé (jour UTC de `now`). Les métriques sont écrites dans l'ordre stable de VITAL_METRICS. */
export async function recordVitalsBeacon(siteId: string, beacon: VitalsBeacon, now: Date = new Date()): Promise<void> {
  const day = utcDay(now);
  const path = await resolveStoredPath(siteId, day, beacon.path);
  for (const { metric, value } of beacon.metrics) {
    await addVitalSample({ siteId, day, path, device: beacon.device, metric }, value);
  }
}

interface SumRow {
  samples: bigint | number | null;
  good: bigint | number | null;
  ni: bigint | number | null;
  poor: bigint | number | null;
  weighted: number | null;
}

const sums = (r: SumRow) => ({
  samples: Number(r.samples ?? 0),
  goodCount: Number(r.good ?? 0),
  needsImprovementCount: Number(r.ni ?? 0),
  poorCount: Number(r.poor ?? 0),
  p75WeightedSum: Number(r.weighted ?? 0),
});

/** Synthèse d'une période se terminant aujourd'hui (UTC). Site sans mesure : synthèse vide. */
export async function readVitalsSummary(siteId: string, periodDays: WebVitalsPeriod, now: Date = new Date()): Promise<WebVitalsSummaryDto> {
  const { from, to } = vitalsPeriodRange(utcDay(now), periodDays);

  const dayRows = await prisma.$queryRaw<(SumRow & { day: string; device: string; metric: string })[]>`
    SELECT "day" AS day, "device" AS device, "metric" AS metric,
           SUM("samples") AS samples, SUM("goodCount") AS good, SUM("needsImprovementCount") AS ni, SUM("poorCount") AS poor,
           SUM("p75" * "samples") AS weighted
    FROM "SeoWebVitalDay"
    WHERE "siteId" = ${siteId} AND "day" >= ${from} AND "day" <= ${to}
    GROUP BY "day", "device", "metric"`;

  const pageRows = await prisma.$queryRaw<(SumRow & { path: string; metric: string })[]>`
    SELECT "path" AS path, "metric" AS metric,
           SUM("samples") AS samples, SUM("goodCount") AS good, SUM("needsImprovementCount") AS ni, SUM("poorCount") AS poor,
           SUM("p75" * "samples") AS weighted
    FROM "SeoWebVitalDay"
    WHERE "siteId" = ${siteId} AND "day" >= ${from} AND "day" <= ${to}
      AND "path" IN (
        SELECT "path" FROM "SeoWebVitalDay"
        WHERE "siteId" = ${siteId} AND "day" >= ${from} AND "day" <= ${to}
        GROUP BY "path" ORDER BY SUM("samples") DESC, "path" ASC LIMIT ${WEB_VITALS_TOP_PAGES}
      )
    GROUP BY "path", "metric"`;

  const other = await prisma.seoWebVitalDay.findFirst({ where: { siteId, day: { gte: from, lte: to }, path: OTHER_PAGES_PATH }, select: { id: true } });

  const dayCells: DayDeviceCell[] = [];
  for (const r of dayRows) {
    if (isVitalMetric(r.metric) && isVitalDevice(r.device)) dayCells.push({ day: r.day, device: r.device, metric: r.metric, ...sums(r) });
  }
  const pageCells: PageCell[] = [];
  for (const r of pageRows) {
    if (isVitalMetric(r.metric)) pageCells.push({ path: r.path, metric: r.metric, ...sums(r) });
  }
  return buildVitalsSummary({ periodDays, from, to, dayCells, pageCells, pagesCapped: !!other });
}
