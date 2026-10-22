/**
 * Boîte à outils partagée par les sources faites d'événements datés ou de mesures par jour (alertes, audit, vitesse, tâches) :
 * jour calendaire local, fenêtres de jours, assemblage des blocs, moteur commun des sources d'événements.
 *
 * Jour calendaire d'un instant : le jour LOCAL du serveur (même règle que `periodFor` du contrat).
 */
import { formatDayFr, shiftDays } from "@/lib/seo/period";
import type { DataBlock, ReportPeriod } from "../types";
import { UNAVAILABLE_NOTE, blockPeriods, changeOf, daysOf, dimensionFor, emptyDataBlock, sortRows, topWithOthers } from "./helpers";
import type { ResolveContext, ResolvedDataBlock, ResolvedSeriesPoint } from "./types";

// ─────────────────────────────────────────────────────────────
// Boîte à outils partagée
// ─────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

/** Jour calendaire LOCAL (AAAA-MM-JJ) d'un instant. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Minuit LOCAL du début du jour AAAA-MM-JJ. */
export function dayStart(day: string): Date {
  return new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
}

/** Minuit LOCAL du lendemain du jour AAAA-MM-JJ (borne de fin EXCLUE d'une période qui se termine ce jour-là). */
export function dayEndExclusive(day: string): Date {
  return dayStart(shiftDays(day, 1));
}

/** Période en instants : de `start` (inclus) à `end` (exclu). */
export interface DayWindow {
  period: ReportPeriod;
  start: Date;
  end: Date;
}

export function windowOf(period: ReportPeriod): DayWindow {
  return { period, start: dayStart(period.start), end: dayEndExclusive(period.end) };
}

/** Une ligne de tableau, de barres ou d'anneau avant tri : `values` est indexé par identifiant de mesure. */
export interface GroupRow {
  label: string;
  values: Record<string, number | null>;
}

/** Bloc « nombre » : valeur, valeur précédente (seulement si le bloc compare) et variation. */
export function finishMetric(block: DataBlock, ctx: Pick<ResolveContext, "period">, value: number | null, previous: number | null, note: string | null): ResolvedDataBlock {
  const base = emptyDataBlock(block, ctx, "");
  if (base.type !== "metric") return emptyDataBlock(block, ctx, "Ce type de bloc ne convient pas à cette mesure.");
  const prev = base.previousPeriod ? previous : null;
  return { ...base, value, previous: prev, change: changeOf(value, prev, base.column.lowerIsBetter), note };
}

/** Bloc « courbe » : une entrée par mesure du bloc, dans l'ordre. */
export function finishLine(
  block: DataBlock,
  ctx: Pick<ResolveContext, "period">,
  series: Array<{ points: ResolvedSeriesPoint[]; previousPoints: ResolvedSeriesPoint[] | null }>,
  note: string | null,
): ResolvedDataBlock {
  const base = emptyDataBlock(block, ctx, "");
  if (base.type !== "line") return emptyDataBlock(block, ctx, "Ce type de bloc ne convient pas à cette mesure.");
  return {
    ...base,
    note,
    series: base.series.map((s, i) => ({ column: s.column, points: series[i]?.points ?? [], previousPoints: base.previousPeriod ? (series[i]?.previousPoints ?? null) : null })),
  };
}

/**
 * Tableau, barres ou anneau à partir de lignes déjà agrégées. Tableau : tri sur `sortBy` (sinon la première mesure) puis
 * `limit`. Barres : les `limit` plus grandes valeurs, sans « Autres ». Anneau : parts positives, le reste dans « Autres ».
 */
export function finishGrouped(block: DataBlock, ctx: Pick<ResolveContext, "period">, groups: GroupRow[], note: string | null): ResolvedDataBlock {
  const base = emptyDataBlock(block, ctx, "");
  const mismatch = () => emptyDataBlock(block, ctx, "Ce type de bloc ne convient pas à cette mesure.");
  if (base.type === "table" && block.type === "table") {
    const sortIndex = Math.max(0, block.sortBy ? block.measures.indexOf(block.sortBy) : 0);
    const rows = groups.map((g) => ({ label: g.label, values: block.measures.map((m) => g.values[m] ?? null) }));
    return { ...base, note, rows: sortRows(rows, sortIndex, block.sortDir).slice(0, block.limit) };
  }
  if (base.type === "bar" && block.type === "bar") {
    const items = groups
      .map((g) => ({ label: g.label, value: g.values[block.measure] ?? null }))
      .filter((i): i is { label: string; value: number } => i.value !== null && Number.isFinite(i.value))
      .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "fr"))
      .slice(0, block.limit);
    return { ...base, note, items };
  }
  if (base.type === "donut" && block.type === "donut") {
    const items = groups
      .map((g) => ({ label: g.label, value: g.values[block.measure] ?? 0 }))
      .filter((i) => Number.isFinite(i.value) && i.value > 0);
    return { ...base, note, items: topWithOthers(items, block.limit), total: items.reduce((s, i) => s + i.value, 0) };
  }
  return mismatch();
}

/** Libellé de jour d'une ligne de tableau (« 12 oct. 2026 »). */
export const dayLabel = (day: string): string => formatDayFr(day);

// ─────────────────────────────────────────────────────────────
// Moteur commun des sources faites d'événements datés (alertes, tâches)
// ─────────────────────────────────────────────────────────────

export interface EventSpec<T> {
  /** Note quand rien ne s'est passé sur la période (« Aucune alerte sur cette période. »). */
  emptyNote: string;
  /** Lit les éléments utiles aux fenêtres demandées (toujours filtrés par site). */
  load(ctx: ResolveContext, windows: DayWindow[]): Promise<T[]>;
  /** Valeur d'une mesure pour ces éléments sur cette fenêtre. */
  measure(measure: string, items: T[], window: DayWindow, ctx: ResolveContext): number;
  /** Libellé du groupe d'un élément pour une dimension autre que la date. */
  groupLabel(dimension: string, item: T): string;
}

export async function resolveEventBlock<T>(block: DataBlock, ctx: ResolveContext, spec: EventSpec<T>): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  const cur = windowOf(current);
  const prev = previous ? windowOf(previous) : null;
  let items: T[];
  try {
    items = await spec.load(ctx, prev ? [cur, prev] : [cur]);
  } catch (err) {
    console.error("[rapports] lecture impossible", block.source, err instanceof Error ? err.message : "erreur inconnue");
    return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  }
  const day = (d: string) => windowOf({ start: d, end: d });

  if (block.type === "metric") {
    const value = spec.measure(block.measure, items, cur, ctx);
    return finishMetric(block, ctx, value, prev ? spec.measure(block.measure, items, prev, ctx) : null, null);
  }

  if (block.type === "line") {
    const pointsOf = (p: ReportPeriod, m: string): ResolvedSeriesPoint[] => daysOf(p).map((d) => ({ date: d, value: spec.measure(m, items, day(d), ctx) }));
    const series = block.measures.map((m) => ({ points: pointsOf(current, m), previousPoints: previous ? pointsOf(previous, m) : null }));
    const empty = series.every((s) => s.points.every((p) => !p.value));
    return finishLine(block, ctx, series, empty ? spec.emptyNote : null);
  }

  const measures = block.type === "table" ? block.measures : [block.measure];
  const dimension = dimensionFor(block.source, block.dimension).id;
  const groups = new Map<string, GroupRow>();
  if (dimension === "date") {
    for (const d of daysOf(current)) {
      groups.set(d, { label: dayLabel(d), values: Object.fromEntries(measures.map((m) => [m, spec.measure(m, items, day(d), ctx)])) });
    }
  } else {
    const byLabel = new Map<string, T[]>();
    for (const item of items) {
      const label = spec.groupLabel(dimension, item);
      const list = byLabel.get(label);
      if (list) list.push(item);
      else byLabel.set(label, [item]);
    }
    for (const [label, list] of byLabel) groups.set(label, { label, values: Object.fromEntries(measures.map((m) => [m, spec.measure(m, list, cur, ctx)])) });
  }
  const rows = [...groups.values()].filter((g) => Object.values(g.values).some((v) => v)); // groupes entièrement à zéro écartés
  return finishGrouped(block, ctx, rows, rows.length === 0 ? spec.emptyNote : null);
}
