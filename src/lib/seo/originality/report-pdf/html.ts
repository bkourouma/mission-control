/**
 * HTML autonome (A4) du « Rapport d'originalité ». Fonction pure : aucune base, aucun réseau, aucune horloge cachée.
 * Tout texte venu du document, des sources ou des concurrents est échappé ; seuls des liens http(s) bornés sont posés.
 */
import { formatCount } from "@/components/seo/ui/format";
import { escapeHtml } from "@/lib/seo/reports/render/escape";
import { formatGeneratedAt } from "@/lib/seo/reports/render/format";
import { resolveBrandColors, safeImageSrc } from "@/lib/seo/reports/render/html";
import { buildStyles } from "@/lib/seo/reports/render/styles";
import type { ReportBranding } from "@/lib/seo/reports/render/types";
import { EXCERPT_MAX, SCORE_THRESHOLDS, type OriginalityLevel, type OriginalityReport, type OriginalitySource } from "../types";

/** Libellés identiques à ceux de l'écran (components/seo/writing/originality/logic.ts). */
export const PDF_LEVEL_LABELS: Record<OriginalityLevel, string> = { good: "Texte original", watch: "À surveiller", low: "Trop repris" };
const LEVEL_COLORS: Record<OriginalityLevel, string> = { good: "#15803d", watch: "#b45309", low: "#b91c1c" };

export const MAX_PASSAGE_ROWS = 60;
export const MAX_REPEAT_ROWS = 30;
export const MAX_PARAPHRASE_ROWS = 30;
export const MAX_LINK_DISPLAY = 200;
const MAX_HREF = 1000;
const MAX_PASSAGE_TEXT = 400;

export const STALE_BANNER = "Le texte a changé depuis ce relevé";
export const DISCLAIMER =
  "La note est une estimation calculée à partir des sources comparées (résultats Google lus au moment du relevé et autres textes du site). Elle ne prouve ni n'exclut un plagiat : relisez les passages signalés avant de décider.";

export interface OriginalityPdfInput {
  siteName: string;
  siteDomain: string;
  documentTitle: string;
  /** Date du relevé. */
  runAt: Date;
  /** Instant de production du PDF. */
  generatedAt: Date;
  report: OriginalityReport;
  /** Texte brut du document tel qu'au moment du relevé ; null si le texte a changé depuis (aucun extrait fiable). */
  documentText: string | null;
  stale: boolean;
  branding: ReportBranding;
}

const nf = (n: number): string => formatCount(n);

function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
}

/** Lien http(s) uniquement ; null sinon. Retourne l'adresse normalisée (href, null si trop longue) et un texte d'affichage borné. */
export function safeHttpLink(raw: string | null | undefined): { href: string | null; display: string } | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const href = url.href;
  return { href: href.length <= MAX_HREF ? href : null, display: truncate(href, MAX_LINK_DISPLAY) };
}

function gaugeSvg(score: number, level: OriginalityLevel): string {
  const value = Math.max(0, Math.min(100, Math.round(Number.isFinite(score) ? score : 0)));
  const color = LEVEL_COLORS[level];
  const x = (v: number): number => 10 + (v / 100) * 280;
  const label = escapeHtml(`Note d'originalité : ${value} sur 100, ${PDF_LEVEL_LABELS[level]}`);
  return (
    `<svg class="gauge" viewBox="0 0 300 34" role="img" aria-label="${label}"><title>${label}</title>` +
    `<rect x="10" y="6" width="280" height="12" rx="6" fill="#e5e7eb"/>` +
    `<rect x="10" y="6" width="${((value / 100) * 280).toFixed(1)}" height="12" rx="6" fill="${color}"/>` +
    [SCORE_THRESHOLDS.watch, SCORE_THRESHOLDS.good]
      .map((t) => `<line x1="${x(t)}" y1="3" x2="${x(t)}" y2="21" stroke="#374151" stroke-width="1"/><text x="${x(t)}" y="31" text-anchor="middle" font-size="8" fill="#4b5563">${t}</text>`)
      .join("") +
    `</svg>`
  );
}

function sourceCell(source: OriginalitySource | undefined): string {
  if (!source) return `<span class="muted">Source inconnue</span>`;
  const label = escapeHtml(source.label.trim() || "Sans titre");
  if (source.kind === "SITE_DOCUMENT") return `<strong>Texte du site</strong><br>${label}`;
  const link = safeHttpLink(source.url);
  const anchor = link?.href ? `<a href="${escapeHtml(link.href)}">${label}</a>` : label;
  const pos = source.position !== null && Number.isFinite(source.position) ? `<br><span class="muted">Position Google : ${nf(source.position)}</span>` : "";
  const shown = link ? `<br><span class="muted url">${escapeHtml(link.display)}</span>` : "";
  return `<strong>Concurrent</strong><br>${anchor}${pos}${shown}`;
}

/** Extrait du texte du document entre deux décalages UTF-16 ; null si les décalages sont incohérents. */
function slicePassage(text: string | null, start: number, end: number): string | null {
  if (text === null || !(start < end) || end > text.length) return null;
  const piece = text.slice(start, end).replace(/\s+/g, " ").trim();
  return piece ? truncate(piece, MAX_PASSAGE_TEXT) : null;
}

function passageCell(text: string | null, start: number, end: number): string {
  const piece = slicePassage(text, start, end);
  return piece === null ? `<span class="muted">—</span>` : escapeHtml(piece);
}

function more(total: number, shown: number, one: string, many: string): string {
  const rest = total - shown;
  return rest > 0 ? `<p class="note">… et ${nf(rest)} ${rest > 1 ? many : one} de plus, non détaillé${rest > 1 ? "s" : ""} ici.</p>` : "";
}

function renderPassages(input: OriginalityPdfInput, byId: Map<string, OriginalitySource>): string {
  const { passages } = input.report;
  if (passages.length === 0) return `<section class="block"><h2>Passages repris</h2><p class="note">Aucun passage repris n'a été relevé.</p></section>`;
  const rows = passages.slice(0, MAX_PASSAGE_ROWS).map(
    (p) =>
      `<tr><td>${passageCell(input.documentText, p.start, p.end)}</td><td class="num">${nf(p.wordCount)}</td><td>${sourceCell(byId.get(p.sourceId))}</td><td class="excerpt">${escapeHtml(truncate(p.excerpt, EXCERPT_MAX))}</td></tr>`,
  );
  return (
    `<section class="block open"><h2>Passages repris</h2>` +
    `<table><thead><tr><th scope="col">Passage de votre texte</th><th scope="col" class="num">Mots</th><th scope="col">Source</th><th scope="col">Extrait de la source</th></tr></thead><tbody>${rows.join("")}</tbody></table>` +
    more(passages.length, MAX_PASSAGE_ROWS, "passage", "passages") +
    `</section>`
  );
}

function renderParaphrases(input: OriginalityPdfInput, byId: Map<string, OriginalitySource>): string {
  const list = input.report.paraphrases ?? [];
  const analysis = input.report.paraphraseAnalysis;
  const message = analysis && analysis.checked === false && analysis.message && analysis.message.trim() ? analysis.message.trim() : null;
  if (list.length === 0 && !message) return "";
  let body = "";
  if (list.length > 0) {
    const rows = list.slice(0, MAX_PARAPHRASE_ROWS).map((p) => {
      const conf = Math.max(0, Math.min(100, Math.round(p.confidence)));
      return `<tr><td>${passageCell(input.documentText, p.start, p.end)}</td><td class="num">${conf} %</td><td>${sourceCell(byId.get(p.sourceId))}</td><td class="excerpt">${escapeHtml(truncate(p.excerpt, EXCERPT_MAX))}</td></tr>`;
    });
    body =
      `<table><thead><tr><th scope="col">Passage de votre texte</th><th scope="col" class="num">Confiance</th><th scope="col">Source</th><th scope="col">Extrait de la source</th></tr></thead><tbody>${rows.join("")}</tbody></table>` +
      more(list.length, MAX_PARAPHRASE_ROWS, "reformulation", "reformulations");
  }
  const intro = list.length > 0 ? `<p class="note">Passages qui disent la même chose que la source avec d'autres mots. La confiance est une estimation.</p>` : "";
  return `<section class="block open"><h2>Reformulations probables</h2>${intro}${body}${message ? `<p class="note">${escapeHtml(message)}</p>` : ""}</section>`;
}

function renderRepeats(input: OriginalityPdfInput): string {
  const { repeats } = input.report;
  if (repeats.length === 0) return "";
  const rows = repeats.slice(0, MAX_REPEAT_ROWS).map(
    (r) => `<tr><td>${passageCell(input.documentText, r.start, r.end)}</td><td class="num">${nf(r.wordCount)}</td><td class="num">${nf(r.occurrences)}</td></tr>`,
  );
  return (
    `<section class="block open"><h2>Répétitions internes</h2><p class="note">Passages que votre texte répète lui-même.</p>` +
    `<table><thead><tr><th scope="col">Passage répété</th><th scope="col" class="num">Mots</th><th scope="col" class="num">Occurrences</th></tr></thead><tbody>${rows.join("")}</tbody></table>` +
    more(repeats.length, MAX_REPEAT_ROWS, "répétition", "répétitions") +
    `</section>`
  );
}

const EXTRA_CSS = `
.stale{background:#fef3c7;color:#78350f;border:1px solid #f59e0b;border-radius:2mm;padding:2mm 4mm;margin-bottom:5mm;font-weight:600;break-inside:avoid}
.score-row{display:flex;align-items:center;gap:8mm;margin-bottom:6mm;break-inside:avoid}
.score-big{font-size:34pt;font-weight:700;line-height:1}
.score-big small{font-size:14pt;color:var(--muted);font-weight:400}
.level{display:inline-block;border:1px solid currentColor;border-radius:99px;padding:0.5mm 3mm;font-size:10pt;font-weight:600;margin-top:2mm}
.gauge{width:80mm;height:auto;flex:none}
.facts{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin:0 0 6mm}
.fact{border:1px solid var(--line);border-top:1mm solid var(--accent);border-radius:2mm;padding:3mm;break-inside:avoid}
.fact b{display:block;font-size:16pt}
.fact span{font-size:9pt;color:var(--muted)}
.block.open{break-inside:auto;page-break-inside:auto}
.muted{color:var(--muted)}
.url{font-size:8pt}
td.excerpt{color:var(--muted);font-style:italic}
a{color:var(--title)}
`;

/** Document HTML5 complet du rapport d'originalité. */
export function buildOriginalityReportHtml(input: OriginalityPdfInput): string {
  const { report, branding } = input;
  const colors = resolveBrandColors(branding);
  const css = buildStyles(colors) + EXTRA_CSS;
  const level: OriginalityLevel = report.level in PDF_LEVEL_LABELS ? report.level : "low";
  const score = Math.max(0, Math.min(100, Math.round(report.score)));
  const byId = new Map(report.sources.map((s) => [s.id, s]));

  const logo = safeImageSrc(branding.logo?.mime ?? null, branding.logo?.data ?? null, ["image/png", "image/jpeg", "image/svg+xml"]);
  const name = branding.name.trim();
  const brand = logo || name ? `<div class="brand">${logo ? `<img src="${logo}" alt="">` : ""}${name ? `<span class="brand-name">${escapeHtml(name)}</span>` : ""}</div>` : "";
  const site = [input.siteName, input.siteDomain].map((s) => s.trim()).filter(Boolean).join(" · ");
  const docTitle = input.documentTitle.trim() || "Sans titre";

  const header =
    `<header class="report-head">${brand}<p class="report-title">Rapport d'originalité</p>` +
    `<p class="report-meta"><strong>${escapeHtml(docTitle)}</strong></p>` +
    (site ? `<p class="report-meta">${escapeHtml(site)}</p>` : "") +
    `<p class="report-meta">Relevé du ${escapeHtml(formatGeneratedAt(input.runAt))}</p>` +
    `<p class="report-meta">Rapport produit le ${escapeHtml(formatGeneratedAt(input.generatedAt))}</p></header>`;

  const banner = input.stale ? `<div class="stale" role="note">${STALE_BANNER} : les extraits de votre texte ne sont pas affichés et la note reflète l'ancienne version.</div>` : "";

  const scoreBlock =
    `<section class="score-row"><div><div class="score-big" style="color:${LEVEL_COLORS[level]}">${score}<small>/100</small></div>` +
    `<span class="level" style="color:${LEVEL_COLORS[level]}">${escapeHtml(PDF_LEVEL_LABELS[level])}</span></div>${gaugeSvg(score, level)}</section>`;

  const facts =
    `<div class="facts"><div class="fact"><b>${nf(report.wordCount)}</b><span>mots dans le texte</span></div>` +
    `<div class="fact"><b>${nf(report.copiedWordCount)}</b><span>mots repris</span></div>` +
    `<div class="fact"><b>${nf(report.sourcesCompared)}</b><span>sources comparées</span></div></div>`;

  const nFail = report.failures.length;
  const failures =
    nFail > 0 ? `<p class="note">${nf(nFail)} page${nFail > 1 ? "s" : ""} concurrente${nFail > 1 ? "s" : ""} n'${nFail > 1 ? "ont" : "a"} pas pu être lue${nFail > 1 ? "s" : ""}.</p>` : "";

  const body =
    banner + header + scoreBlock + facts + failures + renderPassages(input, byId) + renderParaphrases(input, byId) + renderRepeats(input) + `<footer class="report-foot">${escapeHtml(DISCLAIMER)}</footer>`;
  const title = `Rapport d'originalité – ${docTitle}`;
  return `<!DOCTYPE html>\n<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${css}</style></head><body><main class="page">${body}</main></body></html>\n`;
}
