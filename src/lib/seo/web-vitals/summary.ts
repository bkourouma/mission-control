/**
 * Synthèse de lecture de l'écran « Vitesse réelle » — logique PURE, à partir de cases déjà sommées par la base
 * (voir store.ts). Tables vides = DTO complet avec des p75 nuls, jamais d'exception.
 *
 * Méthode du p75 sur une période : voir p75.ts (moyenne des p75 journaliers pondérée par les mesures, encadrée par les compteurs).
 */
import { eachDay, shiftDays } from "@/lib/seo/period";
import {
  OTHER_PAGES_PATH,
  WEB_VITALS_TOP_PAGES,
  type WebVitalMetricSummaryDto,
  type WebVitalsPageSummaryDto,
  type WebVitalsPeriod,
  type WebVitalsSummaryDto,
  type WebVitalsTrendPointDto,
} from "./api-types";
import { VITAL_DEVICES, VITAL_METRICS, type VitalDevice, type VitalMetric } from "./metrics";
import { addToAggregate, emptyAggregate, finalizeAggregate, type VitalAggregate } from "./p75";

/** Case sommée par (jour, appareil, métrique). */
export interface DayDeviceCell extends VitalAggregate {
  day: string;
  device: VitalDevice;
  metric: VitalMetric;
}

/** Case sommée par (page, métrique) sur la période. */
export interface PageCell extends VitalAggregate {
  path: string;
  metric: VitalMetric;
}

/** Période se terminant aujourd'hui (UTC, inclus) : 7 jours = aujourd'hui et les 6 précédents. */
export function vitalsPeriodRange(today: string, periodDays: WebVitalsPeriod): { from: string; to: string } {
  return { from: shiftDays(today, -(periodDays - 1)), to: today };
}

/** Jour UTC AAAA-MM-JJ d'un instant. */
export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

const toDto = (metric: VitalMetric, agg: VitalAggregate): WebVitalMetricSummaryDto => ({ metric, ...finalizeAggregate(metric, agg) });

type AggMap = Map<VitalMetric, VitalAggregate>;

const addTo = (map: AggMap, metric: VitalMetric, cell: VitalAggregate) => map.set(metric, addToAggregate(map.get(metric) ?? emptyAggregate(), cell));
const metricsOf = (map: AggMap | undefined): WebVitalMetricSummaryDto[] => VITAL_METRICS.map((m) => toDto(m, map?.get(m) ?? emptyAggregate()));

export function buildVitalsSummary(input: {
  periodDays: WebVitalsPeriod;
  from: string;
  to: string;
  dayCells: readonly DayDeviceCell[];
  pageCells: readonly PageCell[];
  pagesCapped: boolean;
  topPages?: number;
}): WebVitalsSummaryDto {
  const overall: AggMap = new Map();
  const byDevice = new Map<VitalDevice, AggMap>();
  const byDay = new Map<string, AggMap>();
  for (const cell of input.dayCells) {
    if (cell.samples <= 0 || cell.day < input.from || cell.day > input.to) continue;
    addTo(overall, cell.metric, cell);
    if (!byDevice.has(cell.device)) byDevice.set(cell.device, new Map());
    addTo(byDevice.get(cell.device)!, cell.metric, cell);
    if (!byDay.has(cell.day)) byDay.set(cell.day, new Map());
    addTo(byDay.get(cell.day)!, cell.metric, cell);
  }

  const byPage = new Map<string, AggMap>();
  const pageTotals = new Map<string, number>();
  for (const cell of input.pageCells) {
    if (cell.samples <= 0) continue;
    if (!byPage.has(cell.path)) byPage.set(cell.path, new Map());
    addTo(byPage.get(cell.path)!, cell.metric, cell);
    pageTotals.set(cell.path, (pageTotals.get(cell.path) ?? 0) + cell.samples);
  }
  const pages: WebVitalsPageSummaryDto[] = [...pageTotals.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, input.topPages ?? WEB_VITALS_TOP_PAGES)
    .map(([path, samples]) => ({ path, isOther: path === OTHER_PAGES_PATH, samples, metrics: metricsOf(byPage.get(path)) }));

  const trend: WebVitalsTrendPointDto[] = eachDay({ from: input.from, to: input.to }).map((day) => {
    const metrics = metricsOf(byDay.get(day));
    return {
      day,
      p75: Object.fromEntries(metrics.map((m) => [m.metric, m.p75])) as Record<VitalMetric, number | null>,
      samples: Object.fromEntries(metrics.map((m) => [m.metric, m.samples])) as Record<VitalMetric, number>,
    };
  });

  const metrics = metricsOf(overall);
  return {
    periodDays: input.periodDays,
    from: input.from,
    to: input.to,
    hasData: metrics.some((m) => m.samples > 0),
    metrics,
    devices: VITAL_DEVICES.map((device) => ({ device, metrics: metricsOf(byDevice.get(device)) })),
    pages,
    trend,
    pagesCapped: input.pagesCapped,
  };
}

/** Synthèse vide (aucune mesure) : même forme que la synthèse pleine. */
export const emptyVitalsSummary = (periodDays: WebVitalsPeriod, today: string): WebVitalsSummaryDto =>
  buildVitalsSummary({ periodDays, ...vitalsPeriodRange(today, periodDays), dayCells: [], pageCells: [], pagesCapped: false });
