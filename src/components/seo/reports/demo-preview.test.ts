import { describe, expect, it } from "vitest";
import { BLOCK_TYPES, REPORT_SOURCES, REPORT_TEMPLATES, type ReportBlock } from "@/lib/seo/reports/types";
import { defaultBlock } from "./editor-logic";
import { buildDemoPreviewHtml } from "./demo-preview";

const period = { start: "2026-09-01", end: "2026-09-30" };
const PNG = "iVBORw0KGgoAAAANSUhEUg==";
const all = (): ReportBlock[] => BLOCK_TYPES.map((t, i) => defaultBlock(t, `b-${i}`));

describe("buildDemoPreviewHtml : modèle « Contenu et originalité » et nouvelles sources", () => {
  it("montre les blocs du modèle avec le libellé de la source et leur titre", () => {
    const h = buildDemoPreviewHtml({ name: "Contenu et originalité", blocks: REPORT_TEMPLATES.content.blocks, period });
    expect(h).toContain("Textes les moins originaux");
    expect(h).toContain("Pages avec doublons");
    expect(h).toContain("Originalité · du 1 septembre 2026 au 30 septembre 2026");
    expect(h).toContain("Texte</th>");
    expect(h).toContain("Bon");
  });
  it("couvre Visibilité dans les IA et Liens entrants", () => {
    const blocks = REPORT_SOURCES.filter((s) => s === "ai_visibility" || s === "backlinks").flatMap((s) => [defaultBlock("metric", `m-${s}`, s), defaultBlock("table", `t-${s}`, s), defaultBlock("bar", `b-${s}`, s)]);
    const h = buildDemoPreviewHtml({ name: "Rapport", blocks, period });
    expect(h).toContain("Visibilité dans les IA ·");
    expect(h).toContain("Liens entrants ·");
    expect(h).toContain("Taux de citation");
  });
});

describe("buildDemoPreviewHtml", () => {
  it("est déterministe", () => {
    const a = buildDemoPreviewHtml({ name: "Rapport", blocks: all(), period });
    expect(buildDemoPreviewHtml({ name: "Rapport", blocks: all(), period })).toBe(a);
  });
  it("document complet clair avec période et pied de page", () => {
    const h = buildDemoPreviewHtml({ name: "Rapport", blocks: all(), period });
    expect(h.startsWith("<!doctype html>")).toBe(true);
    expect(h).toContain("210mm");
    expect(h).toContain("du 1 septembre 2026 au 30 septembre 2026");
    expect(h).toContain("Rapport généré par Mission Control");
  });
  it("échappe le nom et les textes", () => {
    const name = `<script>alert(1)</script> "x" & 'y'`;
    const h = buildDemoPreviewHtml({
      name,
      period,
      blocks: [
        { type: "text", id: "t", text: `<img src=x onerror=alert(1)>\n\nDeuxième "para"` },
        { type: "heading", id: "h", text: "<b>gras</b>", level: 2 },
      ],
      branding: { name: "<i>Marque</i>", primaryColor: "#112233", accentColor: "red;}</style><script>" },
    });
    expect(h).not.toContain("<script");
    expect(h).not.toContain("<img src=x");
    expect(h).not.toContain("<b>gras");
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; &amp; &#39;y&#39;");
    expect(h).toContain("&lt;i&gt;Marque&lt;/i&gt;");
    expect(h).toContain("#112233");
    expect(h.match(/<p>/g)?.length).toBe(2);
  });
  it("n'a aucune ressource externe", () => {
    const h = buildDemoPreviewHtml({ name: "R", blocks: [...all(), { type: "image", id: "u", alt: "a", source: "upload", mime: "image/png", data: PNG }], period });
    expect(h).not.toMatch(/https?:\/\//);
    expect(h).not.toMatch(/@import|<link|<script/i);
    const refs = [...h.matchAll(/\b(?:src|href)="([^"]*)"/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(r.startsWith("data:")).toBe(true);
  });
  it("rend les 8 types de blocs", () => {
    const h = buildDemoPreviewHtml({ name: "R", blocks: all(), period });
    expect(h).toContain('class="block metric"');
    expect(h).toContain("<table>");
    expect(h).toContain("<polyline");
    expect(h).toContain("Barres :");
    expect(h).toContain("Anneau :");
    expect(h).toContain('class="heading h2"');
    expect(h).toContain('class="block text"');
    expect(h).toContain("logo-placeholder");
    expect(h).toContain("Clics");
  });
  it("intègre une image valide et ignore une image invalide", () => {
    const ok = buildDemoPreviewHtml({ name: "R", period, blocks: [{ type: "image", id: "u", alt: 'a"b', source: "upload", mime: "image/png", data: PNG }] });
    expect(ok).toContain(`<img src="data:image/png;base64,${PNG}" alt="a&quot;b">`);
    for (const data of ["not base64!", "AAAA", `${PNG}"onerror="x`]) {
      const bad = buildDemoPreviewHtml({ name: "R", period, blocks: [{ type: "image", id: "u", alt: "a", source: "upload", mime: "image/png", data }] });
      expect(bad).not.toContain("<img");
    }
    const noMime = buildDemoPreviewHtml({ name: "R", period, blocks: [{ type: "image", id: "u", alt: "a", source: "upload" }] });
    expect(noMime).not.toContain("<img");
  });
});
