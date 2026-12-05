/**
 * Aperçu de démonstration d'un rapport : un document HTML complet (A4, thème clair, polices système, CSS en ligne) construit
 * sans aucun accès au réseau. Fonction PURE et déterministe : les chiffres factices viennent d'une empreinte du texte
 * (identifiant du bloc, mesure, période), jamais de l'horloge ni du hasard.
 *
 * Sécurité : tout texte inséré est échappé ; aucune ressource externe (ni lien, ni script, ni import) ; une image ajoutée
 * n'est intégrée que si son contenu passe `checkLogoContent`, sous la forme d'une adresse `data:` reconstruite ici.
 */
import {
  DEFAULT_BRANDING,
  IMAGE_MIMES,
  REPORT_SOURCE_LABELS,
  SOURCE_MEASURES,
  blockPeriod,
  checkLogoContent,
  dataBlockTitle,
  dimensionDef,
  measureDef,
  type DataBlock,
  type MeasureDef,
  type ReportBlock,
  type ReportPeriod,
} from "@/lib/seo/reports/types";

export interface DemoPreviewInput {
  name: string;
  blocks: ReportBlock[];
  period: ReportPeriod;
  branding?: { name: string; primaryColor: string; accentColor: string };
}

/** Échappe les cinq caractères sensibles du HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// ─── Empreinte et chiffres factices ──────────────────────────

/** Empreinte FNV-1a 32 bits d'un texte. */
function fingerprint(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
/** Nombre factice dans [0, 1[ attaché à un texte. */
const unit = (seed: string) => fingerprint(seed) / 4294967296;
const between = (seed: string, min: number, max: number) => min + unit(seed) * (max - min);

const NBSP = " ";
/** Nombre à la française : espace insécable entre milliers, virgule décimale. */
function formatNumber(n: number, decimals = 0): string {
  const [int, frac] = Math.abs(n).toFixed(decimals).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${n < 0 ? "-" : ""}${grouped}${frac ? `,${frac}` : ""}`;
}

/** Valeur factice d'une mesure, déjà formatée selon son unité. */
function sampleRaw(def: MeasureDef, seed: string): number {
  switch (def.unit) {
    case "count":
      return Math.round(between(seed, 120, 24000));
    case "percent":
      return Math.round(between(seed, 10, 600)) / 10;
    case "position":
      return Math.round(between(seed, 30, 400)) / 10;
    case "score":
      return Math.round(between(seed, 42, 98));
    case "ms":
      return Math.round(between(seed, 900, 4500));
    case "ratio":
      return Math.round(between(seed, 1, 25)) / 100;
  }
}
function formatMeasure(def: MeasureDef, value: number): string {
  switch (def.unit) {
    case "count":
      return formatNumber(value);
    case "percent":
      return `${formatNumber(value, 1)}${NBSP}%`;
    case "position":
      return formatNumber(value, 1);
    case "score":
      return `${formatNumber(value)}/100`;
    case "ms":
      return `${formatNumber(value / 1000, 1)}${NBSP}s`;
    case "ratio":
      return formatNumber(value, 2);
  }
}

// ─── Dates ───────────────────────────────────────────────────

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
/** « 2026-09-01 » devient « 1 septembre 2026 » ; un texte qui n'est pas un jour est renvoyé tel quel. */
function longDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}
const periodText = (p: ReportPeriod) => (p.start === p.end ? `le ${longDay(p.start)}` : `du ${longDay(p.start)} au ${longDay(p.end)}`);

// ─── Couleurs ────────────────────────────────────────────────

const HEX = /^#[0-9a-fA-F]{6}$/;
const safeColor = (c: string | undefined, fallback: string) => (c && HEX.test(c) ? c.toLowerCase() : fallback);
const PALETTE_REST = ["#0f766e", "#9333ea", "#be123c", "#4b5563", "#0369a1", "#a16207"];

// ─── Blocs ───────────────────────────────────────────────────

const SAMPLE_LABELS: Record<string, string[]> = {
  query: ["chaussures de running", "avis crème solaire", "meilleur aspirateur", "location voiture", "recette tarte", "assurance habitation", "vélo électrique", "code promo"],
  keyword: ["chaussures de running", "avis crème solaire", "meilleur aspirateur", "location voiture", "recette tarte", "assurance habitation", "vélo électrique", "code promo"],
  page: ["/", "/produits", "/blog/guide-achat", "/contact", "/tarifs", "/blog/conseils", "/a-propos", "/faq"],
  country: ["France", "Belgique", "Suisse", "Canada", "Luxembourg", "Sénégal", "Maroc", "Côte d'Ivoire"],
  device: ["Mobile", "Ordinateur", "Tablette"],
  domain: ["concurrent-a.example", "concurrent-b.example", "concurrent-c.example", "concurrent-d.example", "concurrent-e.example", "concurrent-f.example"],
  severity: ["Erreur", "Avertissement", "Remarque"],
  status: ["Ouvert", "Résolu", "En cours", "Ignoré"],
  priority: ["Haute", "Moyenne", "Basse"],
  type: ["Contenu", "Technique", "Liens", "Local"],
  kind: ["Chute de trafic", "Perte de position", "Erreur technique", "Lenteur"],
  check: ["Balise title manquante", "Lien cassé", "Image sans texte alternatif", "Page lente", "Redirection en chaîne", "Contenu dupliqué"],
  assignee: ["Équipe SEO", "Rédaction", "Développement"],
  document: ["Guide d'achat des chaussures de running", "Comment choisir sa crème solaire", "Les meilleurs aspirateurs du moment", "Louer une voiture en vacances", "Recette de la tarte aux pommes", "Comparatif des assurances habitation", "Nos conseils pour entretenir un vélo électrique", "Les codes promo : mode d'emploi"],
  level: ["Bon", "À surveiller", "Faible"],
  model: ["ChatGPT", "Gemini", "Claude", "Perplexity"],
  prompt: ["Quel est le meilleur site pour louer une voiture ?", "Comment choisir une assurance habitation ?", "Où acheter des chaussures de running ?", "Quelle crème solaire choisir pour un enfant ?"],
};
function sampleLabel(block: DataBlock, dimension: string, i: number): string {
  const pool = SAMPLE_LABELS[dimension];
  if (pool) return pool[i % pool.length];
  return `${dimensionDef(block.source, dimension)?.label ?? dimension} ${i + 1}`;
}
const rowCount = (block: DataBlock & { limit: number }, available: number) => Math.min(block.limit, available, 8);

const caption = (block: DataBlock, input: DemoPreviewInput) =>
  `<p class="meta">${escapeHtml(REPORT_SOURCE_LABELS[block.source])} · ${escapeHtml(periodText(blockPeriod(block.period, input.period)))}</p>`;
const blockTitleHtml = (block: DataBlock) => `<h3 class="block-title">${escapeHtml(dataBlockTitle(block))}</h3>`;

function renderMetric(block: Extract<DataBlock, { type: "metric" }>, input: DemoPreviewInput): string {
  const def = measureDef(block.source, block.measure) ?? SOURCE_MEASURES[block.source][0];
  const seed = `${block.id}|${block.source}|${block.measure}|${input.period.start}|${input.period.end}`;
  const value = formatMeasure(def, sampleRaw(def, seed));
  let delta = "";
  if (block.compare) {
    const pct = Math.round(between(`${seed}|delta`, -250, 250)) / 10;
    const good = pct === 0 ? true : def.lowerIsBetter ? pct < 0 : pct > 0;
    const sign = pct > 0 ? "+" : pct < 0 ? "−" : "";
    const arrow = pct > 0 ? "▲" : pct < 0 ? "▼" : "■";
    delta = `<p class="delta ${good ? "good" : "bad"}">${arrow} ${sign}${formatNumber(Math.abs(pct), 1)}${NBSP}% <span>par rapport à la période précédente</span></p>`;
  }
  return `<section class="block metric">${blockTitleHtml(block)}<p class="big">${escapeHtml(value)}</p>${delta}${caption(block, input)}</section>`;
}

function renderTable(block: Extract<DataBlock, { type: "table" }>, input: DemoPreviewInput): string {
  const defs = block.measures.map((m) => measureDef(block.source, m)).filter((d): d is MeasureDef => d !== null);
  const dimLabel = dimensionDef(block.source, block.dimension)?.label ?? block.dimension;
  const n = rowCount(block, 8);
  const rows = Array.from({ length: n }, (_, i) => {
    const label = sampleLabel(block, block.dimension, i);
    return { label, values: defs.map((d) => sampleRaw(d, `${block.id}|${block.dimension}|${label}|${d.id}`)) };
  });
  const sortIdx = Math.max(0, defs.findIndex((d) => d.id === (block.sortBy ?? defs[0]?.id)));
  const dir = block.sortDir === "asc" ? 1 : -1;
  rows.sort((a, b) => dir * (a.values[sortIdx] - b.values[sortIdx]));
  const head = `<tr><th scope="col">${escapeHtml(dimLabel)}</th>${defs.map((d) => `<th scope="col" class="num">${escapeHtml(d.label)}</th>`).join("")}</tr>`;
  const body = rows
    .map((r) => `<tr><td>${escapeHtml(r.label)}</td>${r.values.map((v, i) => `<td class="num">${escapeHtml(formatMeasure(defs[i], v))}</td>`).join("")}</tr>`)
    .join("");
  return `<section class="block">${blockTitleHtml(block)}<table><thead>${head}</thead><tbody>${body}</tbody></table>${caption(block, input)}</section>`;
}

function renderLine(block: Extract<DataBlock, { type: "line" }>, input: DemoPreviewInput, primary: string, accent: string): string {
  const W = 640;
  const H = 180;
  const colors = [primary, accent, PALETTE_REST[0]];
  const points = 14;
  const defs = block.measures.map((m) => measureDef(block.source, m)).filter((d): d is MeasureDef => d !== null);
  const lines = defs.map((def, k) => {
    // Marche factice : base propre à la mesure, petites variations d'un point à l'autre.
    let v = between(`${block.id}|${def.id}|base`, 0.3, 0.7);
    const ys = Array.from({ length: points }, (_, i) => {
      v = Math.min(0.95, Math.max(0.05, v + (unit(`${block.id}|${def.id}|${i}`) - 0.5) * 0.3));
      return v;
    });
    const pts = ys.map((y, i) => `${Math.round((i / (points - 1)) * (W - 20) + 10)},${Math.round((1 - y) * (H - 20) + 10)}`).join(" ");
    return `<polyline fill="none" stroke="${colors[k % colors.length]}" stroke-width="2.5" stroke-linejoin="round" points="${pts}"/>`;
  });
  const legend = defs.map((d, k) => `<li><span class="dot" style="background:${colors[k % colors.length]}"></span>${escapeHtml(d.label)}</li>`).join("");
  const label = escapeHtml(`Courbe : ${dataBlockTitle(block)}`);
  return `<section class="block">${blockTitleHtml(block)}<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${label}"><rect x="0" y="0" width="${W}" height="${H}" fill="#f9fafb"/><line x1="10" y1="${H - 10}" x2="${W - 10}" y2="${H - 10}" stroke="#d1d5db"/>${lines.join("")}</svg><ul class="legend">${legend}</ul>${caption(block, input)}</section>`;
}

/** Valeurs factices de catégories, de la plus grande à la plus petite. */
function categoryValues(block: Extract<DataBlock, { type: "bar" | "donut" }>, def: MeasureDef, n: number) {
  const items = Array.from({ length: n }, (_, i) => {
    const label = sampleLabel(block, block.dimension, i);
    return { label, value: sampleRaw(def, `${block.id}|${block.dimension}|${label}|${def.id}`) };
  });
  return items.sort((a, b) => b.value - a.value);
}

function renderBar(block: Extract<DataBlock, { type: "bar" }>, input: DemoPreviewInput, primary: string): string {
  const def = measureDef(block.source, block.measure) ?? SOURCE_MEASURES[block.source][0];
  const items = categoryValues(block, def, rowCount(block, 8));
  const max = Math.max(1, ...items.map((i) => i.value));
  const rowH = 26;
  const H = items.length * rowH + 8;
  const bars = items
    .map((it, i) => {
      const w = Math.max(2, Math.round((it.value / max) * 330));
      const y = i * rowH + 4;
      return `<text x="0" y="${y + 15}" font-size="12" fill="#374151">${escapeHtml(it.label)}</text><rect x="200" y="${y + 3}" width="${w}" height="16" rx="3" fill="${primary}"/><text x="${206 + w}" y="${y + 15}" font-size="12" fill="#111827">${escapeHtml(formatMeasure(def, it.value))}</text>`;
    })
    .join("");
  const label = escapeHtml(`Barres : ${dataBlockTitle(block)}`);
  return `<section class="block">${blockTitleHtml(block)}<svg viewBox="0 0 640 ${H}" width="100%" role="img" aria-label="${label}">${bars}</svg>${caption(block, input)}</section>`;
}

function renderDonut(block: Extract<DataBlock, { type: "donut" }>, input: DemoPreviewInput, primary: string, accent: string): string {
  const def = measureDef(block.source, block.measure) ?? SOURCE_MEASURES[block.source][0];
  const items = categoryValues(block, def, rowCount(block, 8));
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  const colors = [primary, accent, ...PALETTE_REST];
  const R = 60;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const arcs = items
    .map((it, i) => {
      const len = (it.value / total) * C;
      const arc = `<circle cx="80" cy="80" r="${R}" fill="none" stroke="${colors[i % colors.length]}" stroke-width="28" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 80 80)"/>`;
      offset += len;
      return arc;
    })
    .join("");
  const legend = items
    .map((it, i) => `<li><span class="dot" style="background:${colors[i % colors.length]}"></span>${escapeHtml(it.label)} : ${escapeHtml(formatMeasure(def, it.value))} (${formatNumber((it.value / total) * 100, 1)}${NBSP}%)</li>`)
    .join("");
  const label = escapeHtml(`Anneau : ${dataBlockTitle(block)}`);
  return `<section class="block">${blockTitleHtml(block)}<div class="donut"><svg viewBox="0 0 160 160" width="160" height="160" role="img" aria-label="${label}">${arcs}</svg><ul class="legend col">${legend}</ul></div>${caption(block, input)}</section>`;
}

function renderBlock(block: ReportBlock, input: DemoPreviewInput, primary: string, accent: string): string {
  switch (block.type) {
    case "metric":
      return renderMetric(block, input);
    case "table":
      return renderTable(block, input);
    case "line":
      return renderLine(block, input, primary, accent);
    case "bar":
      return renderBar(block, input, primary);
    case "donut":
      return renderDonut(block, input, primary, accent);
    case "heading":
      return `<h${block.level} class="heading h${block.level}">${escapeHtml(block.text)}</h${block.level}>`;
    case "text": {
      const paras = block.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      return `<section class="block text">${paras.map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("")}</section>`;
    }
    case "image": {
      if (block.source === "branding_logo") {
        return `<figure class="block image"><div class="logo-placeholder" role="img" aria-label="${escapeHtml(block.alt)}">Logo</div></figure>`;
      }
      // Image ajoutée : intégrée seulement si le type est autorisé et le contenu valide ; sinon le bloc est ignoré.
      if (!block.mime || !block.data || !(IMAGE_MIMES as readonly string[]).includes(block.mime) || checkLogoContent(block.mime, block.data) !== null) return "";
      return `<figure class="block image"><img src="data:${block.mime};base64,${block.data}" alt="${escapeHtml(block.alt)}"></figure>`;
    }
  }
}

// ─── Document ────────────────────────────────────────────────

/** Document HTML complet de l'aperçu de démonstration. */
export function buildDemoPreviewHtml(input: DemoPreviewInput): string {
  const primary = safeColor(input.branding?.primaryColor, DEFAULT_BRANDING.primaryColor);
  const accent = safeColor(input.branding?.accentColor, DEFAULT_BRANDING.accentColor);
  const brandName = input.branding?.name.trim() ?? "";
  const body = input.blocks.map((b) => renderBlock(b, input, primary, accent)).join("\n");
  const css = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; background: #e5e7eb; color: #111827; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 14px; line-height: 1.5; }
.page { width: 210mm; max-width: 100%; margin: 0 auto; background: #ffffff; padding: 18mm 16mm; min-height: 297mm; }
.head { border-bottom: 4px solid ${primary}; padding-bottom: 12px; margin-bottom: 18px; }
.brand { margin: 0 0 4px; color: ${accent}; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; font-size: 12px; }
.doc-title { margin: 0; font-size: 26px; line-height: 1.2; color: ${primary}; overflow-wrap: anywhere; }
.period { margin: 6px 0 0; color: #4b5563; }
.block { margin: 0 0 18px; break-inside: avoid; }
.block-title { margin: 0 0 6px; font-size: 14px; color: #374151; }
.meta { margin: 6px 0 0; font-size: 11px; color: #6b7280; }
.heading { margin: 22px 0 10px; color: ${primary}; overflow-wrap: anywhere; }
.h1 { font-size: 22px; } .h2 { font-size: 18px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; } .h3 { font-size: 15px; }
.metric .big { margin: 0; font-size: 34px; font-weight: 700; color: ${primary}; line-height: 1.1; }
.delta { margin: 4px 0 0; font-weight: 600; } .delta span { font-weight: 400; color: #6b7280; }
.good { color: #047857; } .bad { color: #b91c1c; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th, td { padding: 5px 8px; border-bottom: 1px solid #e5e7eb; text-align: left; }
th { background: #f3f4f6; color: #374151; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
svg { display: block; max-width: 100%; }
.legend { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; }
.legend.col { flex-direction: column; margin: 0; }
.dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; }
.donut { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }
.text p { margin: 0 0 8px; overflow-wrap: anywhere; }
.image img { max-width: 100%; height: auto; }
.logo-placeholder { width: 96px; height: 96px; display: flex; align-items: center; justify-content: center; background: #f3f4f6; border: 1px dashed #9ca3af; color: #6b7280; font-size: 13px; }
.foot { margin-top: 28px; padding-top: 10px; border-top: 1px solid #e5e7eb; font-size: 11px; color: #6b7280; text-align: center; }
@media print { body { background: #ffffff; } .page { margin: 0; } }`;
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.name)}</title>
<style>${css}
</style>
</head>
<body>
<main class="page">
<header class="head">
${brandName ? `<p class="brand">${escapeHtml(brandName)}</p>` : ""}
<h1 class="doc-title">${escapeHtml(input.name)}</h1>
<p class="period">Période : ${escapeHtml(periodText(input.period))}</p>
</header>
${body}
<footer class="foot">Rapport généré par Mission Control</footer>
</main>
</body>
</html>
`;
}
