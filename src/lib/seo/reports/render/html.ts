/**
 * Rendu HTML d'un rapport : fonction pure (aucune base, aucun réseau, aucune horloge cachée), une page A4 imprimable en thème clair.
 * Le document n'appelle AUCUNE ressource externe : styles en ligne, polices système, images en data URL, graphiques en SVG en ligne.
 * Tout texte venu des données est échappé (voir escape.ts) ; seules des couleurs #rrggbb validées entrent dans le CSS.
 */
import { REPORT_SOURCE_LABELS, DEFAULT_BRANDING, checkLogoContent } from "../types";
import type { ResolvedBar, ResolvedBlock, ResolvedDonut, ResolvedHeading, ResolvedImage, ResolvedLine, ResolvedMetric, ResolvedTable } from "../data/types";
import { lineHasData, renderBarChart, renderDonutChart, renderLineChart, type ChartColors } from "./charts";
import { escapeHtml } from "./escape";
import { formatDeltaValue, formatGeneratedAt, formatPeriodFr, formatValue, safeColor, titleColorFor } from "./format";
import { buildStyles } from "./styles";
import { formatSignedPercent } from "@/components/seo/ui/format";
import type { ReportBranding, ReportRenderInput } from "./types";

const NO_DATA = "Aucune donnée sur cette période.";
const IMAGE_MIMES: Record<string, string> = { "image/png": "image/png", "image/jpeg": "image/jpeg", "image/svg+xml": "image/svg+xml" };

/** Data URL d'une image dont le type et le contenu sont validés (signature, base64, 300 Ko) ; null sinon. */
export function safeImageSrc(mime: string | null, data: string | null, allowed: readonly string[]): string | null {
  if (!mime || !data || !allowed.includes(mime) || !IMAGE_MIMES[mime]) return null;
  if (checkLogoContent(mime, data) !== null) return null;
  return `data:${IMAGE_MIMES[mime]};base64,${data}`;
}

/** Couleurs du branding : chacune validée, sinon celle du contrat. */
export function resolveBrandColors(branding: Pick<ReportBranding, "primaryColor" | "accentColor">): { primary: string; accent: string; title: string } {
  const primary = safeColor(branding.primaryColor, DEFAULT_BRANDING.primaryColor);
  const accent = safeColor(branding.accentColor, DEFAULT_BRANDING.accentColor);
  return { primary, accent, title: titleColorFor(primary) };
}

// ── Blocs ────────────────────────────────────────────────────

function head(block: { title: string; source: keyof typeof REPORT_SOURCE_LABELS; period: { start: string; end: string }; previousPeriod: { start: string; end: string } | null }): string {
  const sub = [REPORT_SOURCE_LABELS[block.source], formatPeriodFr(block.period)];
  if (block.previousPeriod) sub.push(`comparée à ${formatPeriodFr(block.previousPeriod)}`);
  return `<div class="block-head"><p class="block-title">${escapeHtml(block.title)}</p><p class="block-sub">${escapeHtml(sub.join(" · "))}</p></div>`;
}

const noteHtml = (note: string | null): string => (note ? `<p class="note">${escapeHtml(note)}</p>` : "");
const section = (cls: string, inner: string): string => `<section class="block ${cls}">${inner}</section>`;
const emptyBlock = (block: Parameters<typeof head>[0] & { note: string | null }, cls: string): string =>
  section(cls, head(block) + `<p class="note">${escapeHtml(block.note ?? NO_DATA)}</p>`);

function renderHeading(b: ResolvedHeading): string {
  const level = b.level === 2 || b.level === 3 ? b.level : 1;
  return `<h${level} class="heading">${escapeHtml(b.text)}</h${level}>`;
}

function renderText(text: string): string {
  const paragraphs = text
    .split(/\r?\n(?:[ \t]*\r?\n)+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (paragraphs.length === 0) return "";
  return paragraphs.map((p) => `<p>${p.split(/\r?\n/).map(escapeHtml).join("<br>")}</p>`).join("");
}

function renderImage(b: ResolvedImage, branding: ReportBranding): string {
  const src =
    b.origin === "branding_logo"
      ? safeImageSrc(branding.logo?.mime ?? null, branding.logo?.data ?? null, ["image/png", "image/jpeg", "image/svg+xml"])
      : safeImageSrc(b.mime, b.data, ["image/png", "image/jpeg"]);
  if (!src) return "";
  return section("block-image", `<img src="${src}" alt="${escapeHtml(b.alt)}">`);
}

function renderMetric(b: ResolvedMetric): string {
  if (b.value === null) return emptyBlock(b, "metric");
  let change = "";
  if (b.change) {
    const arrow = b.change.direction === "up" ? "▲" : b.change.direction === "down" ? "▼" : "→";
    const tone = b.change.good === true ? "good" : b.change.good === false ? "bad" : "neutral";
    const amount = b.change.pct !== null ? formatSignedPercent(b.change.pct) : formatDeltaValue(b.change.abs, b.column.unit);
    const prev = b.previous !== null ? ` <span class="metric-prev">(avant : ${escapeHtml(formatValue(b.previous, b.column.unit))})</span>` : "";
    change = `<p class="metric-change ${tone}">${arrow} ${escapeHtml(amount)}${prev}</p>`;
  }
  return section("metric", head(b) + `<p class="metric-value">${escapeHtml(formatValue(b.value, b.column.unit))}</p>` + change + noteHtml(b.note));
}

function renderTable(b: ResolvedTable): string {
  if (b.rows.length === 0) return emptyBlock(b, "table");
  const cols = b.columns;
  const thead = `<thead><tr><th scope="col">${escapeHtml(b.dimension.label)}</th>${cols.map((c) => `<th scope="col" class="num">${escapeHtml(c.label)}</th>`).join("")}</tr></thead>`;
  const rows = b.rows.map(
    (r) => `<tr><td>${escapeHtml(r.label)}</td>${cols.map((c, i) => `<td class="num">${escapeHtml(formatValue(r.values[i] ?? null, c.unit))}</td>`).join("")}</tr>`,
  );
  return section("table", head(b) + `<table>${thead}<tbody>${rows.join("")}</tbody></table>` + noteHtml(b.note));
}

function renderLine(b: ResolvedLine, colors: ChartColors): string {
  if (b.series.length === 0 || !lineHasData(b)) return emptyBlock(b, "line");
  return section("line", head(b) + renderLineChart(b, colors) + noteHtml(b.note));
}

function renderBar(b: ResolvedBar): string {
  if (b.items.length === 0) return emptyBlock(b, "bar");
  return section("bar", head(b) + renderBarChart(b) + noteHtml(b.note));
}

function renderDonut(b: ResolvedDonut, colors: ChartColors): string {
  if (!b.items.some((i) => i.value > 0)) return emptyBlock(b, "donut");
  return section("donut", head(b) + renderDonutChart(b, colors) + noteHtml(b.note));
}

function renderBlocks(blocks: ResolvedBlock[], branding: ReportBranding, colors: ChartColors): string {
  const out: string[] = [];
  let run: string[] = [];
  const flush = (): void => {
    if (run.length === 0) return;
    out.push(`<div class="grid">${run.join("")}</div>`);
    run = [];
  };
  for (const b of blocks) {
    if (b.type === "metric") {
      run.push(renderMetric(b));
      continue;
    }
    flush();
    switch (b.type) {
      case "heading":
        out.push(renderHeading(b));
        break;
      case "text":
        out.push(renderText(b.text));
        break;
      case "image":
        out.push(renderImage(b, branding));
        break;
      case "table":
        out.push(renderTable(b));
        break;
      case "line":
        out.push(renderLine(b, colors));
        break;
      case "bar":
        out.push(renderBar(b));
        break;
      case "donut":
        out.push(renderDonut(b, colors));
        break;
    }
  }
  flush();
  return out.join("");
}

// ── Document ─────────────────────────────────────────────────

function renderHeader(input: ReportRenderInput): string {
  const logo = safeImageSrc(input.branding.logo?.mime ?? null, input.branding.logo?.data ?? null, ["image/png", "image/jpeg", "image/svg+xml"]);
  const name = input.branding.name.trim();
  const brand = logo || name ? `<div class="brand">${logo ? `<img src="${logo}" alt="">` : ""}${name ? `<span class="brand-name">${escapeHtml(name)}</span>` : ""}</div>` : "";
  const site = [input.siteName, input.siteDomain].map((s) => s.trim()).filter(Boolean);
  return (
    `<header class="report-head">${brand}<p class="report-title">${escapeHtml(input.reportName)}</p>` +
    `<p class="report-meta"><strong>${escapeHtml(site.join(" · "))}</strong></p>` +
    `<p class="report-meta">Période : ${escapeHtml(formatPeriodFr(input.period))}</p>` +
    `<p class="report-meta">Généré le ${escapeHtml(formatGeneratedAt(input.generatedAt))}</p></header>`
  );
}

function renderSummary(summary: string | null, note: string | null): string {
  const lines = (summary ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 0) return `<section class="summary"><h2>Résumé</h2><ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul></section>`;
  if (note && note.trim()) return `<section class="summary"><h2>Résumé</h2><p class="note">${escapeHtml(note.trim())}</p></section>`;
  return "";
}

/** Document HTML5 complet du rapport. */
export function renderReportHtml(input: ReportRenderInput): string {
  const colors = resolveBrandColors(input.branding);
  const css = buildStyles(colors);
  const title = [input.reportName, input.siteName].map((s) => s.trim()).filter(Boolean).join(" – ") || "Rapport";
  const body =
    (input.preview ? `<div class="preview">Aperçu</div>` : "") +
    renderHeader(input) +
    renderSummary(input.summary, input.summaryNote) +
    renderBlocks(input.blocks, input.branding, colors) +
    `<footer class="report-foot">Rapport généré par Mission Control</footer>`;
  return `<!DOCTYPE html>\n<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${css}</style></head><body><main class="page">${body}</main></body></html>\n`;
}

