import { describe, expect, it } from "vitest";
import type { Change, ResolvedBlock, ResolvedColumn, ResolvedDonut, ResolvedLine, ResolvedMetric, ResolvedTable } from "../data/types";
import { escapeHtml } from "./escape";
import { contrastWithWhite, formatValue, titleColorFor } from "./format";
import { renderReportHtml } from "./html";
import type { ReportRenderInput } from "./types";

// Un PNG 1x1 réel (signature iVBORw0KGgo) et un JPEG minimal (signature /9j/).
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const JPEG = "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
const SVG = Buffer.from('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>').toString("base64");

const col = (measure: string, unit: ResolvedColumn["unit"], lowerIsBetter = false, label = measure): ResolvedColumn => ({ measure, label, unit, lowerIsBetter });
const period = { start: "2026-09-01", end: "2026-09-30" };
const prevPeriod = { start: "2026-08-02", end: "2026-08-31" };
const base = (id: string, source: "gsc" | "alerts" = "gsc") => ({ id, title: `Bloc ${id}`, source, period, previousPeriod: null, note: null });

function input(over: Partial<ReportRenderInput> = {}): ReportRenderInput {
  return {
    reportName: "Rapport mensuel",
    siteName: "Mon site",
    siteDomain: "exemple.fr",
    period,
    generatedAt: new Date(2026, 9, 1, 14, 30),
    branding: { name: "Agence Test", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: null },
    summary: null,
    summaryNote: null,
    blocks: [],
    ...over,
  };
}

const change = (abs: number, pct: number | null, good: boolean | null, direction: Change["direction"]): Change => ({ abs, pct, good, direction });

function metric(id: string, over: Partial<ResolvedMetric> = {}): ResolvedMetric {
  return { ...base(id), type: "metric", column: col("clicks", "count", false, "Clics"), value: 1234, previous: 1000, change: change(234, 0.234, true, "up"), ...over };
}

function lineBlock(over: Partial<ResolvedLine> = {}): ResolvedLine {
  const pts = (vals: Array<number | null>) => vals.map((value, i) => ({ date: `2026-09-${String(i + 1).padStart(2, "0")}`, value }));
  return {
    ...base("l1"),
    type: "line",
    series: [{ column: col("clicks", "count", false, "Clics"), points: pts([10, 20, null, 40, 30]), previousPoints: pts([5, 15, 25, 35, 20]) }],
    ...over,
  };
}

const table = (over: Partial<ResolvedTable> = {}): ResolvedTable => ({
  ...base("t1"),
  type: "table",
  dimension: { id: "query", label: "Requête" },
  columns: [col("clicks", "count", false, "Clics"), col("ctr", "percent", false, "CTR")],
  rows: [
    { label: "seo", values: [120, 0.042] },
    { label: "audit", values: [80, null] },
  ],
  ...over,
});

const donut = (items: Array<{ label: string; value: number }>): ResolvedDonut => ({
  ...base("d1"),
  type: "donut",
  column: col("clicks", "count", false, "Clics"),
  dimension: { id: "device", label: "Appareil" },
  items,
  total: items.reduce((a, i) => a + i.value, 0),
});

const tagsOf = (html: string): string[] => html.match(/<[^>]+>/g) ?? [];

describe("escapeHtml", () => {
  it("échappe & < > \" ' et retire les caractères de contrôle", () => {
    expect(escapeHtml(`<a href="x">&'</a>\u0000`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  });
});

describe("renderReportHtml – structure et ressources externes", () => {
  const full: ResolvedBlock[] = [
    { type: "heading", id: "h", text: "Titre", level: 2 },
    { type: "text", id: "x", text: "Un\ndeux\n\nTrois" },
    metric("m1"),
    metric("m2"),
    metric("m3"),
    metric("m4"),
    table(),
    lineBlock(),
    { ...base("b1"), type: "bar", column: col("clicks", "count"), dimension: { id: "page", label: "Page" }, items: [{ label: "/a", value: 10 }, { label: "/b", value: 4 }] },
    donut([{ label: "Mobile", value: 60 }, { label: "Autres", value: 40 }]),
    { type: "image", id: "i", alt: "Logo", origin: "branding_logo", mime: null, data: null },
    { type: "image", id: "i2", alt: "Photo", origin: "upload", mime: "image/png", data: PNG },
  ];
  const html = renderReportHtml(input({ blocks: full, summary: "a\nb\nc\nd\ne", branding: { name: "Agence", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: { mime: "image/svg+xml", data: SVG } } }));

  it("produit un document HTML5 complet, en français, A4", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<html lang="fr">');
    expect(html).toContain("@page{size:A4");
    expect(html).toContain("print-color-adjust:exact");
    expect(html).toContain("break-inside:avoid");
    expect(html).toContain("Rapport généré par Mission Control");
    expect(html).toContain("Période : ");
    expect(html).toContain("Généré le ");
  });

  it("n'appelle aucune ressource externe", () => {
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toMatch(/url\(\s*["']?https?:/i);
    expect(html).not.toMatch(/\b(src|href)\s*=\s*["']?\s*https?:/i);
    expect(html).not.toMatch(/xmlns/i);
    expect(html).not.toMatch(/https?:\/\//i);
    for (const tag of tagsOf(html)) {
      if (/^<(img)\b/i.test(tag)) expect(tag).toMatch(/src="data:image\/(png|jpeg|svg\+xml);base64,/);
    }
  });
});

describe("renderReportHtml – échappement", () => {
  it("ne produit aucune balise ni attribut actif depuis des données hostiles", () => {
    const evil = `<script>alert(1)</script>"><img src=x onerror=alert(2)>`;
    const html = renderReportHtml(
      input({
        reportName: evil,
        siteName: evil,
        siteDomain: evil,
        summary: evil,
        summaryNote: evil,
        branding: { name: evil, primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: null },
        blocks: [
          { type: "heading", id: "h", text: evil, level: 1 },
          { type: "text", id: "t", text: evil },
          { type: "image", id: "i", alt: evil, origin: "upload", mime: "image/png", data: PNG },
          metric("m", { title: evil, note: evil, column: col("clicks", "count", false, evil) }),
          table({ title: evil, note: evil, dimension: { id: "q", label: evil }, columns: [col("c", "count", false, evil)], rows: [{ label: evil, values: [1] }] }),
          lineBlock({ title: evil, note: evil, series: [{ column: col("c", "count", false, evil), points: [{ date: evil, value: 1 }, { date: "2026-09-02", value: 2 }], previousPoints: null }] }),
          { ...base("b"), title: evil, type: "bar", column: col("c", "count", false, evil), dimension: { id: "p", label: evil }, items: [{ label: evil, value: 3 }] },
          { ...donut([{ label: evil, value: 3 }]), title: evil },
        ],
      }),
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img src=x");
    // Chaque balise du document est l'une des nôtres : aucune ne porte d'attribut actif.
    for (const tag of tagsOf(html)) {
      // Hors des valeurs entre guillemets (texte inerte), aucun nom d'attribut ne commence par « on ».
      const withoutValues = tag.replace(/"[^"]*"/g, '""');
      expect(withoutValues).not.toMatch(/\bon[a-z]+\s*=/i);
      expect(withoutValues).not.toMatch(/alert\(/i);
    }
    const imgs = html.match(/<img[^>]*>/g) ?? [];
    expect(imgs.length).toBe(1);
    expect(imgs[0]).toMatch(/^<img src="data:image\/png;base64,[A-Za-z0-9+/=]+" alt="[^"<>]*">$/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("renderReportHtml – couleurs et logo", () => {
  it("retombe sur les couleurs du contrat quand elles sont invalides et n'injecte jamais la valeur", () => {
    const evil = "red;}</style><script>alert(1)</script>";
    const html = renderReportHtml(input({ branding: { name: "", primaryColor: evil, accentColor: "#12", logo: null } }));
    expect(html).not.toContain("alert(1)");
    expect(html).toContain("--primary:#1d4ed8");
    expect(html).toContain("--accent:#f59e0b");
  });

  it("utilise la couleur principale pour les titres seulement si elle est assez contrastée", () => {
    expect(titleColorFor("#1d4ed8")).toBe("#1d4ed8");
    expect(titleColorFor("#ffff00")).toBe("#111827");
    expect(contrastWithWhite("#000000")).toBeGreaterThan(20);
    expect(contrastWithWhite("#ffffff")).toBeCloseTo(1, 1);
    const html = renderReportHtml(input({ branding: { name: "", primaryColor: "#ffff00", accentColor: "#f59e0b", logo: null } }));
    expect(html).toContain("--title:#111827");
    expect(html).toContain("--primary:#ffff00");
  });

  it("affiche un logo valide", () => {
    for (const [mime, data] of [["image/png", PNG], ["image/jpeg", JPEG], ["image/svg+xml", SVG]] as const) {
      const html = renderReportHtml(input({ branding: { name: "A", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: { mime, data } } }));
      expect(html).toContain(`<img src="data:${mime};base64,${data}"`);
    }
  });

  it("ignore un logo invalide (base64 douteux, type ou signature incorrects)", () => {
    for (const logo of [
      { mime: "image/png" as const, data: "pas du base64 !" },
      { mime: "image/png" as const, data: JPEG },
      { mime: "image/jpeg" as const, data: PNG },
      { mime: "image/svg+xml" as const, data: Buffer.from("<html></html>").toString("base64") },
      { mime: "image/gif" as unknown as "image/png", data: PNG },
      { mime: "image/png" as const, data: `${PNG}"onerror="x` },
    ]) {
      const html = renderReportHtml(input({ branding: { name: "A", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo } }));
      expect(html).not.toContain("<img");
    }
  });
});

describe("renderReportHtml – résumé", () => {
  it("affiche les lignes du résumé sous le titre « Résumé »", () => {
    const html = renderReportHtml(input({ summary: "Un\nDeux\n\nTrois\nQuatre\nCinq" }));
    expect(html).toContain("<h2>Résumé</h2>");
    expect((html.match(/<li>/g) ?? []).length).toBe(5);
  });
  it("affiche la mention à défaut de résumé, et rien sans mention", () => {
    expect(renderReportHtml(input({ summaryNote: "Résumé automatique indisponible : test." }))).toContain("Résumé automatique indisponible : test.");
    expect(renderReportHtml(input())).not.toContain("Résumé");
  });
  it("affiche le bandeau Aperçu", () => {
    expect(renderReportHtml(input({ preview: true }))).toContain('<div class="preview">Aperçu</div>');
    expect(renderReportHtml(input())).not.toContain("Aperçu");
  });
});

describe("renderReportHtml – blocs de texte et d'image", () => {
  it("transforme les retours à la ligne en paragraphes ou <br>, jamais en HTML", () => {
    const html = renderReportHtml(input({ blocks: [{ type: "text", id: "t", text: "<b>a</b>\nb\n\nc" }] }));
    expect(html).toContain("<p>&lt;b&gt;a&lt;/b&gt;<br>b</p><p>c</p>");
  });
  it("omet une image téléversée invalide ou trop grosse, et le logo sans branding", () => {
    const big = "A".repeat(Math.ceil((300 * 1024 + 10) / 3) * 4);
    const bad = (mime: "image/png" | "image/jpeg" | null, data: string | null) =>
      renderReportHtml(input({ blocks: [{ type: "image", id: "i", alt: "x", origin: "upload", mime, data }] }));
    expect(bad("image/png", "!!!")).not.toContain("<img");
    expect(bad("image/png", JPEG)).not.toContain("<img");
    expect(bad("image/png", `iVBORw0KGgo${big}`)).not.toContain("<img");
    expect(bad(null, null)).not.toContain("<img");
    expect(renderReportHtml(input({ blocks: [{ type: "image", id: "i", alt: "x", origin: "branding_logo", mime: null, data: null }] }))).not.toContain("<img");
    expect(bad("image/png", PNG)).toContain('alt="x"');
  });
  it("affiche le logo de la structure dans le corps du rapport", () => {
    const html = renderReportHtml(
      input({
        branding: { name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: { mime: "image/png", data: PNG } },
        blocks: [{ type: "image", id: "i", alt: "Logo", origin: "branding_logo", mime: null, data: null }],
      }),
    );
    expect(html).toContain('class="block block-image"');
  });
});

describe("renderReportHtml – mesures", () => {
  it("formate selon l'unité", () => {
    expect(formatValue(1234, "count")).toBe("1 234");
    expect(formatValue(0.042, "percent")).toBe("4,2 %");
    expect(formatValue(7.34, "position")).toBe("7,3");
    expect(formatValue(82, "score")).toBe("82/100");
    expect(formatValue(1800, "ms")).toBe("1,8 s");
    expect(formatValue(640, "ms")).toBe("640 ms");
    expect(formatValue(0.05, "ratio")).toBe("0,05");
    expect(formatValue(null, "count")).toBe("—");
  });

  it("colore la variation selon change.good (sens inversé pour lowerIsBetter)", () => {
    const up = renderReportHtml(input({ blocks: [metric("a", { column: col("position", "position", true, "Position"), value: 9, previous: 7, change: change(2, 2 / 7, false, "up") })] }));
    expect(up).toContain('class="metric-change bad"');
    expect(up).toContain("▲");
    const down = renderReportHtml(input({ blocks: [metric("a", { column: col("position", "position", true, "Position"), value: 5, previous: 7, change: change(-2, -2 / 7, true, "down") })] }));
    expect(down).toContain('class="metric-change good"');
    expect(down).toContain("▼");
    expect(down).toContain("−28,6 %");
    const flat = renderReportHtml(input({ blocks: [metric("a", { change: change(0, 0, null, "flat") })] }));
    expect(flat).toContain('class="metric-change neutral"');
  });

  it("affiche l'écart absolu quand la variation relative est impossible", () => {
    const html = renderReportHtml(input({ blocks: [metric("a", { previous: 0, change: change(1234, null, true, "up") })] }));
    expect(html).toContain("▲ +1 234");
  });

  it("sans variation ni donnée : valeur seule, ou titre + note", () => {
    expect(renderReportHtml(input({ blocks: [metric("a", { change: null, previous: null })] }))).not.toContain('class="metric-change');
    const empty = renderReportHtml(input({ blocks: [metric("a", { value: null, change: null, note: "Aucune donnée Search Console sur cette période." })] }));
    expect(empty).toContain("Bloc a");
    expect(empty).toContain("Aucune donnée Search Console sur cette période.");
    expect(empty).not.toContain(`class="metric-value`);
    expect(renderReportHtml(input({ blocks: [metric("a", { value: null, change: null })] }))).toContain("Aucune donnée sur cette période.");
  });

  it("range les nombres consécutifs en grille, un groupe par suite", () => {
    const html = renderReportHtml(input({ blocks: [metric("1"), metric("2"), metric("3"), { type: "text", id: "t", text: "x" }, metric("4")] }));
    expect((html.match(/<div class="grid">/g) ?? []).length).toBe(2);
    expect(html).toContain("grid-template-columns:repeat(3,1fr)");
  });

  it("indique la source et la période du bloc, et la période de comparaison", () => {
    const html = renderReportHtml(input({ blocks: [metric("a", { previousPeriod: prevPeriod })] }));
    expect(html).toContain("Search Console · 1 – 30 sept. 2026 · comparée à");
  });
});

describe("renderReportHtml – tableaux", () => {
  it("aligne les nombres à droite et met le libellé de la dimension en première colonne", () => {
    const html = renderReportHtml(input({ blocks: [table()] }));
    expect(html).toContain('<th scope="col">Requête</th>');
    expect(html).toContain('<th scope="col" class="num">Clics</th>');
    expect(html).toContain('<td class="num">4,2 %</td>');
    expect(html).toContain('<td class="num">—</td>');
  });
  it("tableau vide : titre + note", () => {
    const html = renderReportHtml(input({ blocks: [table({ rows: [], note: "Aucune donnée." })] }));
    expect(html).not.toContain("<table");
    expect(html).toContain("Aucune donnée.");
  });
});

describe("renderReportHtml – courbes", () => {
  it("dessine une courbe SVG accessible, avec précédente en pointillé et trou sur les valeurs nulles", () => {
    const html = renderReportHtml(input({ blocks: [lineBlock({ previousPeriod: prevPeriod })] }));
    expect(html).toContain('role="img"');
    expect(html).toContain("<title>Bloc l1</title>");
    expect(html).toMatch(/aria-label="Bloc l1\. Clics : 10 le 1 sept\., 30 le 5 sept\."/);
    expect(html).toContain("stroke-dasharray");
    expect(html).toContain("Pointillé : période précédente");
    // La valeur manquante (jour 3) coupe la courbe en deux segments.
    const path = html.match(/<path d="([^"]+)" fill="none" stroke="#1d4ed8" stroke-width/);
    expect(path).not.toBeNull();
    expect((path![1].match(/M/g) ?? []).length).toBe(2);
    expect(html).toMatch(/viewBox="0 0 700 230"/);
  });
  it("légende de 3 séries au plus, avec couleurs distinctes", () => {
    const s = lineBlock().series[0];
    const html = renderReportHtml(input({ blocks: [lineBlock({ series: [s, s, s, s] })] }));
    expect((html.match(/class="sw"/g) ?? []).length).toBe(3);
  });
  it("séries d'unités différentes : échelles propres signalées", () => {
    const a = lineBlock().series[0];
    const b = { ...a, column: col("position", "position", true, "Position") };
    expect(renderReportHtml(input({ blocks: [lineBlock({ series: [a, b] })] }))).toContain("Échelle propre à chaque courbe");
  });
  it("un seul point et toutes valeurs nulles", () => {
    const one = lineBlock({ series: [{ column: col("clicks", "count"), points: [{ date: "2026-09-01", value: 5 }], previousPoints: null }] });
    expect(renderReportHtml(input({ blocks: [one] }))).toContain("<path");
    const none = lineBlock({ series: [{ column: col("clicks", "count"), points: [{ date: "2026-09-01", value: null }], previousPoints: null }], note: "Rien ici." });
    const html = renderReportHtml(input({ blocks: [none] }));
    expect(html).not.toContain("<svg");
    expect(html).toContain("Rien ici.");
  });
});

describe("renderReportHtml – barres et anneaux", () => {
  it("barres : valeurs affichées, largeur proportionnelle", () => {
    const html = renderReportHtml(input({ blocks: [{ ...base("b"), type: "bar", column: col("clicks", "count"), dimension: { id: "p", label: "Page" }, items: [{ label: "/a", value: 200 }, { label: "/b", value: 100 }] }] }));
    expect(html).toContain("width:100.0%");
    expect(html).toContain("width:50.0%");
    expect(html).toContain('<span class="bar-val">200</span>');
  });
  it("anneau : légende avec valeur et pourcentage, « Autres » en gris", () => {
    const html = renderReportHtml(input({ blocks: [donut([{ label: "Mobile", value: 60 }, { label: "Autres", value: 40 }])] }));
    expect(html).toContain(`Mobile <span class="val">60 (`);
    expect(html).toContain("(60,0 %)");
    expect(html).toContain("(40,0 %)");
    expect(html).toContain("background:#9ca3af");
    expect((html.match(/<circle/g) ?? []).length).toBe(2);
  });
  it("anneau d'une seule part : cercle complet", () => {
    const html = renderReportHtml(input({ blocks: [donut([{ label: "Tout", value: 5 }])] }));
    expect((html.match(/<circle/g) ?? []).length).toBe(1);
    expect(html).toContain("(100,0 %)");
  });
  it("sans données : titre + note", () => {
    const html = renderReportHtml(input({ blocks: [donut([]), { ...base("b"), type: "bar", column: col("c", "count"), dimension: { id: "p", label: "P" }, items: [] }] }));
    expect(html).not.toContain("<circle");
    expect((html.match(/Aucune donnée sur cette période\./g) ?? []).length).toBe(2);
  });
});

describe("renderReportHtml – performance", () => {
  it("rend 40 blocs en moins de 200 ms", () => {
    const blocks: ResolvedBlock[] = [];
    for (let i = 0; i < 8; i++) blocks.push(metric(`m${i}`), table({ id: `t${i}` }), lineBlock({ id: `l${i}` }), donut([{ label: "A", value: 3 }, { label: "B", value: 1 }]), { type: "text", id: `x${i}`, text: "ok" });
    expect(blocks.length).toBe(40);
    renderReportHtml(input({ blocks }));
    const t0 = performance.now();
    renderReportHtml(input({ blocks }));
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
