/** Outils communs aux fonctions de résolution des blocs (purs, sans accès à la base). */
import { blockPeriod, dataBlockTitle, dimensionDef, measureDef, previousPeriod, type DataBlock, type ReportPeriod, type ReportSource } from "../types";
import type { Change, ResolveContext, ResolvedColumn, ResolvedDataBlock } from "./types";

/** Texte standard quand une source n'a aucune ligne sur la période. */
export const noDataNote = (sourceLabel: string): string => `Aucune donnée ${sourceLabel} sur cette période.`;
/** Texte standard quand la lecture a échoué (le détail technique n'est jamais affiché). */
export const UNAVAILABLE_NOTE = "Ces données n'ont pas pu être lues pour le moment.";

/** Période du bloc et période de comparaison (null si le bloc n'en demande pas). */
export function blockPeriods(block: DataBlock, ctx: Pick<ResolveContext, "period">): { current: ReportPeriod; previous: ReportPeriod | null } {
  const current = blockPeriod(block.period, ctx.period);
  const wantsCompare = (block.type === "metric" || block.type === "line") && block.compare;
  return { current, previous: wantsCompare ? previousPeriod(current) : null };
}

/** Mesure telle qu'elle s'affiche. Lève si la mesure n'existe pas pour la source (le contrat l'a déjà validé à l'écriture). */
export function columnFor(source: ReportSource, measure: string): ResolvedColumn {
  const def = measureDef(source, measure);
  if (!def) throw new Error(`Mesure inconnue : ${source}/${measure}`);
  return { measure: def.id, label: def.label, unit: def.unit, lowerIsBetter: def.lowerIsBetter === true };
}

export function dimensionFor(source: ReportSource, dimension: string): { id: string; label: string } {
  const def = dimensionDef(source, dimension);
  if (!def) throw new Error(`Dimension inconnue : ${source}/${dimension}`);
  return { id: def.id, label: def.label };
}

/** Variation entre deux valeurs. Null si l'une des deux manque. */
export function changeOf(current: number | null, previous: number | null, lowerIsBetter = false): Change | null {
  if (current === null || previous === null || !Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const abs = current - previous;
  const flat = Math.abs(abs) < 1e-9;
  const direction = flat ? "flat" : abs > 0 ? "up" : "down";
  return {
    abs,
    pct: previous === 0 ? null : abs / Math.abs(previous),
    direction,
    good: flat ? null : lowerIsBetter ? abs < 0 : abs > 0,
  };
}

/**
 * Garde les plus grandes valeurs (ordre décroissant, égalités départagées par le libellé) et regroupe le reste dans « Autres »
 * en dernier, pour `limit` éléments au plus. Les valeurs nulles ou négatives ne comptent pas.
 */
export function topWithOthers(items: Array<{ label: string; value: number }>, limit: number, othersLabel = "Autres"): Array<{ label: string; value: number }> {
  const sorted = items.filter((i) => Number.isFinite(i.value) && i.value > 0).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "fr"));
  if (sorted.length <= limit) return sorted;
  const kept = sorted.slice(0, limit - 1);
  const rest = sorted.slice(limit - 1).reduce((sum, i) => sum + i.value, 0);
  return [...kept, { label: othersLabel, value: rest }];
}

/** Tri d'un tableau sur une colonne (valeurs nulles en dernier), égalités départagées par le libellé. */
export function sortRows<T extends { label: string; values: Array<number | null> }>(rows: T[], columnIndex: number, dir: "asc" | "desc"): T[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a.values[columnIndex] ?? null;
    const y = b.values[columnIndex] ?? null;
    if (x === null && y === null) return a.label.localeCompare(b.label, "fr");
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * sign || a.label.localeCompare(b.label, "fr");
  });
}

/**
 * Bloc vide de la forme voulue, avec une note. Sert quand la source n'a rien à montrer ou quand la lecture échoue : le rapport
 * se produit quand même.
 */
export function emptyDataBlock(block: DataBlock, ctx: Pick<ResolveContext, "period">, note: string): ResolvedDataBlock {
  const { current, previous } = blockPeriods(block, ctx);
  const base = { id: block.id, source: block.source, period: current, previousPeriod: previous, note };
  const title = dataBlockTitle(block);
  switch (block.type) {
    case "metric":
      return { ...base, type: "metric", title, column: columnFor(block.source, block.measure), value: null, previous: null, change: null };
    case "table":
      return { ...base, type: "table", title, dimension: dimensionFor(block.source, block.dimension), columns: block.measures.map((m) => columnFor(block.source, m)), rows: [] };
    case "line":
      return { ...base, type: "line", title, series: block.measures.map((m) => ({ column: columnFor(block.source, m), points: [], previousPoints: null })) };
    case "bar":
      return { ...base, type: "bar", title, column: columnFor(block.source, block.measure), dimension: dimensionFor(block.source, block.dimension), items: [] };
    case "donut":
      return { ...base, type: "donut", title, column: columnFor(block.source, block.measure), dimension: dimensionFor(block.source, block.dimension), items: [], total: 0 };
  }
}

/** Jours AAAA-MM-JJ d'une période, un par un. */
export function daysOf(period: ReportPeriod): string[] {
  const out: string[] = [];
  const end = Date.parse(`${period.end}T00:00:00Z`);
  for (let t = Date.parse(`${period.start}T00:00:00Z`); t <= end; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
