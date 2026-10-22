/** Graphiques du rapport : SVG en ligne (courbe, anneau) et barres HTML. Fonctions pures, tout texte est échappé. */
import { allIntegers, alignPrevious, linePath, niceScale, seriesExtent, tickCountForWidth, tickIndices } from "@/components/seo/ui/chart-math";
import { formatPercent, formatShortDate } from "@/components/seo/ui/format";
import type { ResolvedBar, ResolvedDonut, ResolvedLine } from "../data/types";
import { escapeHtml } from "./escape";
import { formatAxisValue, formatValue, isHexColor } from "./format";

/** Couleurs fixes des parts d'un anneau après la couleur principale et l'accent. */
const EXTRA_COLORS = ["#0f766e", "#7c3aed", "#be185d", "#475569", "#ca8a04", "#0369a1", "#65a30d", "#b45309"];
const OTHERS_COLOR = "#9ca3af";
const FALLBACK_COLOR = "#1d4ed8";

export interface ChartColors {
  primary: string;
  accent: string;
}

const safe = (c: string): string => (isHexColor(c) ? c : FALLBACK_COLOR);

/** Couleur de la courbe n (0 = principale, 1 = accent, 2 = vert-bleu). */
export function seriesColor(colors: ChartColors, index: number): string {
  return [safe(colors.primary), safe(colors.accent), EXTRA_COLORS[0]][index] ?? EXTRA_COLORS[0];
}

/** Couleur de la part n d'un anneau. */
export function sliceColor(colors: ChartColors, index: number, isOthers: boolean): string {
  if (isOthers) return OTHERS_COLOR;
  const palette = [safe(colors.primary), safe(colors.accent), ...EXTRA_COLORS];
  return palette[index % palette.length];
}

const n1 = (v: number): string => v.toFixed(1);

// ── Courbe ───────────────────────────────────────────────────

const W = 700;
const H = 230;
const M = { top: 12, right: 14, bottom: 26, left: 54 };

/** Vrai si au moins une valeur de la courbe est renseignée. */
export function lineHasData(block: ResolvedLine): boolean {
  return block.series.some((s) => s.points.some((p) => p.value !== null && Number.isFinite(p.value)));
}

/** Courbe en SVG (1 à 3 séries) suivie de sa légende HTML. */
export function renderLineChart(block: ResolvedLine, colors: ChartColors): string {
  const series = block.series.slice(0, 3);
  const innerW = W - M.left - M.right;
  const innerH = H - M.top - M.bottom;
  const count = Math.max(...series.map((s) => s.points.length), 1);
  const dates = (series.find((s) => s.points.length === count) ?? series[0]).points.map((p) => p.date);
  const sharedAxis = series.every((s) => s.column.unit === series[0].column.unit);

  const xAt = (i: number): number => M.left + (count === 1 ? innerW / 2 : (i * innerW) / (count - 1));
  const valuesOf = (s: (typeof series)[number]): Array<number | null> => [...s.points.map((p) => p.value), ...(s.previousPoints ?? []).map((p) => p.value)];

  // Une échelle par courbe quand les unités diffèrent, sinon une échelle commune.
  const scaleFor = (vals: Array<Array<number | null>>, unit: string) => {
    const ext = seriesExtent(vals);
    const integer = unit === "count" && vals.every((v) => allIntegers(v));
    return niceScale(ext?.min ?? 0, ext?.max ?? 1, 4, { includeZero: unit === "count" || unit === "percent", integer });
  };
  const common = sharedAxis ? scaleFor(series.map(valuesOf), series[0].column.unit) : null;
  const scales = series.map((s) => common ?? scaleFor([valuesOf(s)], s.column.unit));
  const gridScale = scales[0];
  const yAt = (v: number, sc: { min: number; max: number }): number => M.top + innerH - ((v - sc.min) / (sc.max - sc.min || 1)) * innerH;

  const parts: string[] = [];
  for (const t of gridScale.ticks) {
    const y = yAt(t, gridScale);
    parts.push(`<line x1="${M.left}" y1="${n1(y)}" x2="${W - M.right}" y2="${n1(y)}" stroke="#e5e7eb" stroke-width="1"/>`);
    if (sharedAxis) {
      parts.push(
        `<text x="${M.left - 6}" y="${n1(y + 3.5)}" text-anchor="end" font-size="10.5" fill="#4b5563">${escapeHtml(formatAxisValue(t, series[0].column.unit, gridScale.step))}</text>`,
      );
    }
  }
  parts.push(`<line x1="${M.left}" y1="${M.top + innerH}" x2="${W - M.right}" y2="${M.top + innerH}" stroke="#9ca3af" stroke-width="1"/>`);

  for (const i of tickIndices(count, tickCountForWidth(innerW))) {
    const anchor = i === 0 ? "start" : i === count - 1 ? "end" : "middle";
    parts.push(
      `<text x="${n1(xAt(i))}" y="${H - 8}" text-anchor="${anchor}" font-size="10.5" fill="#4b5563">${escapeHtml(formatShortDate(dates[i] ?? ""))}</text>`,
    );
  }

  series.forEach((s, si) => {
    const color = seriesColor(colors, si);
    const sc = scales[si];
    if (s.previousPoints) {
      const prev = alignPrevious(s.previousPoints, count).map((p, i) => ({ x: xAt(i), y: p && p.value !== null ? yAt(p.value, sc) : null }));
      const d = linePath(prev);
      if (d) parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-opacity="0.55" stroke-width="1.6" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
    const cur = s.points.map((p, i) => ({ x: xAt(i), y: p.value !== null ? yAt(p.value, sc) : null }));
    const d = linePath(cur);
    if (d) parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`);
  });

  const summary = series
    .map((s) => {
      const filled = s.points.filter((p) => p.value !== null);
      if (filled.length === 0) return `${s.column.label} : aucune valeur`;
      const first = filled[0];
      const last = filled[filled.length - 1];
      return `${s.column.label} : ${formatValue(first.value, s.column.unit)} le ${formatShortDate(first.date)}, ${formatValue(last.value, s.column.unit)} le ${formatShortDate(last.date)}`;
    })
    .join(" ; ");
  const label = escapeHtml(`${block.title}. ${summary}`);

  const svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}"><title>${escapeHtml(block.title)}</title>${parts.join("")}</svg>`;

  const items = series.map((s, si) => {
    const filled = s.points.filter((p) => p.value !== null);
    const lastValue = filled.length ? formatValue(filled[filled.length - 1].value, s.column.unit) : null;
    return (
      `<li><span class="sw" style="background:${seriesColor(colors, si)}"></span>${escapeHtml(s.column.label)}` +
      (lastValue ? ` <span class="val">(dernière valeur : ${escapeHtml(lastValue)})</span>` : "") +
      `</li>`
    );
  });
  if (series.some((s) => s.previousPoints)) items.push(`<li><span class="val">Pointillé : période précédente</span></li>`);
  if (!sharedAxis) items.push(`<li><span class="val">Échelle propre à chaque courbe</span></li>`);
  return `${svg}<ul class="legend">${items.join("")}</ul>`;
}

// ── Barres ───────────────────────────────────────────────────

/** Barres horizontales (HTML) : libellé, barre proportionnelle à la plus grande valeur, valeur formatée. */
export function renderBarChart(block: ResolvedBar): string {
  const max = Math.max(...block.items.map((i) => i.value), 0);
  const rows = block.items.map((item) => {
    const pct = max > 0 && item.value > 0 ? Math.max(1, Math.min(100, (item.value / max) * 100)) : 0;
    return (
      `<li class="bar-row"><span class="bar-label">${escapeHtml(item.label)}</span>` +
      `<span class="bar-track"><span class="bar-fill" style="width:${pct.toFixed(1)}%"></span></span>` +
      `<span class="bar-val">${escapeHtml(formatValue(item.value, block.column.unit))}</span></li>`
    );
  });
  return `<ul class="bars">${rows.join("")}</ul>`;
}

// ── Anneau ───────────────────────────────────────────────────

/** Anneau SVG (parts positives) suivi de sa légende : libellé, valeur et pourcentage. */
export function renderDonutChart(block: ResolvedDonut, colors: ChartColors): string {
  const items = block.items.filter((i) => Number.isFinite(i.value) && i.value > 0);
  const sum = items.reduce((acc, i) => acc + i.value, 0);
  const total = block.total > 0 ? block.total : sum;
  const R = 40;
  const C = 2 * Math.PI * R;
  const isOthers = (i: number): boolean => items[i].label === "Autres" && i === items.length - 1 && items.length > 1;

  let offset = 0;
  const arcs = items.map((item, i) => {
    const len = sum > 0 ? (item.value / sum) * C : 0;
    const circle = `<circle cx="60" cy="60" r="${R}" fill="none" stroke="${sliceColor(colors, i, isOthers(i))}" stroke-width="20" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 60 60)"/>`;
    offset += len;
    return circle;
  });
  const totalText = formatValue(total, block.column.unit);
  const summary = items
    .slice(0, 3)
    .map((i) => `${i.label} ${formatPercent(total > 0 ? i.value / total : null)}`)
    .join(", ");
  const label = escapeHtml(`${block.title}. Total : ${totalText}. ${summary}`);
  const svg =
    `<svg viewBox="0 0 120 120" role="img" aria-label="${label}"><title>${escapeHtml(block.title)}</title>` +
    arcs.join("") +
    `<text x="60" y="64" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">${escapeHtml(totalText)}</text></svg>`;

  const legend = items.map(
    (item, i) =>
      `<li><span class="sw" style="background:${sliceColor(colors, i, isOthers(i))}"></span>${escapeHtml(item.label)} <span class="val">${escapeHtml(formatValue(item.value, block.column.unit))} (${escapeHtml(formatPercent(total > 0 ? item.value / total : null))})</span></li>`,
  );
  return `<div class="donut-wrap">${svg}<ul class="legend">${legend.join("")}</ul></div>`;
}
