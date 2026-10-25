import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ReportRenderInput } from "./render/types";
import { REPORT_TEMPLATES, reportBlocksSchema, templateBlocks } from "./types";

/**
 * Rapport « Contenu et originalité » de bout en bout : modèle prêt → résolution contre une vraie base SQLite temporaire →
 * rendu HTML → chiffres du résumé. Un site sans donnée (blocs vides avec une note) et un site avec relevés.
 */

let dir: string;
let db: typeof import("@/lib/db");
let resolve: typeof import("./data/resolve");
let render: typeof import("./render/html");
let summary: typeof import("./summary");

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };
const XSS = "<script>alert(1)</script> Guide";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-content-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  resolve = await import("./data/resolve");
  render = await import("./render/html");
  summary = await import("./summary");
  for (const id of ["VIDE", "PLEIN"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
  await db.prisma.seoWritingDocument.create({ data: { id: "d1", siteId: "PLEIN", siteDomain: "plein.com", keyword: "k", title: XSS } });
  await db.prisma.seoOriginalityRun.create({ data: { documentId: "d1", contentHash: "h", score: 42, level: "low", report: JSON.stringify({ passages: [{ excerpt: "EXTRAIT-SECRET" }, {}] }) } });
  await db.prisma.seoWritingDocument.create({ data: { id: "d2", siteId: "PLEIN", siteDomain: "plein.com", keyword: "k2", title: "Texte solide" } });
  await db.prisma.seoOriginalityRun.create({ data: { documentId: "d2", contentHash: "h2", score: 92, level: "good", report: "{}" } });
  await db.prisma.seoPageOriginalityScan.create({ data: { id: "sc", siteId: "PLEIN", status: "DONE", origin: "MANUAL" } });
  await db.prisma.seoPageOriginality.create({ data: { scanId: "sc", url: "https://plein.com/page-dupliquee", score: 55, level: "low", duplicates: JSON.stringify([{ excerpt: "EXTRAIT-SECRET" }]) } });
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function build(siteId: string) {
  const blocks = await resolve.resolveReportBlocks(templateBlocks("content"), { siteId, period: PERIOD, now: new Date(2026, 9, 2, 7) });
  const input: ReportRenderInput = {
    reportName: "Contenu et originalité",
    siteName: siteId,
    siteDomain: `${siteId}.com`,
    period: PERIOD,
    generatedAt: new Date(2026, 9, 2, 7),
    branding: { name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: null },
    summary: null,
    summaryNote: null,
    blocks,
  };
  return { blocks, html: render.renderReportHtml(input) };
}

describe("modèle « Contenu et originalité »", () => {
  it("ses blocs passent le schéma et tiennent dans la limite", () => {
    const r = reportBlocksSchema.safeParse(REPORT_TEMPLATES.content.blocks);
    expect(r.success, r.success ? "" : JSON.stringify(r.error.issues)).toBe(true);
  });

  it("site sans donnée : tous les blocs sont vides avec une note en français", async () => {
    const { blocks, html } = await build("VIDE");
    expect(blocks).toHaveLength(REPORT_TEMPLATES.content.blocks.length);
    for (const b of blocks) {
      if (b.type === "metric") expect([b.value, b.note === null]).toEqual([null, false]);
      if (b.type === "table") expect([b.rows.length, b.note === null]).toEqual([0, false]);
      if (b.type === "donut") expect([b.items.length, b.note === null]).toEqual([0, false]);
    }
    expect(html).toContain("Contenu et originalité");
    expect(html).toContain("Textes de la rédaction");
    expect(html).toContain("Textes les moins originaux");
    expect(html).toContain("Donnée non disponible : aucun texte n&#39;a encore été analysé pour l&#39;originalité.");
    expect(html).toContain("Donnée non disponible : aucune analyse des pages publiées n&#39;a encore été terminée.");
  });

  it("site avec relevés : valeurs, tableaux triés, titre de texte échappé, aucun extrait", async () => {
    const { blocks, html } = await build("PLEIN");
    const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
    expect(byId["t-note-textes"]).toMatchObject({ type: "metric", value: 67 }); // (42 + 92) / 2
    expect(byId["t-textes-analyses"]).toMatchObject({ value: 2 });
    expect(byId["t-textes-sous-60"]).toMatchObject({ value: 1 });
    expect(byId["t-pages-analysees"]).toMatchObject({ value: 1 });
    expect(byId["t-pages-doublons"]).toMatchObject({ value: 1 });
    expect(byId["t-table-textes"]).toMatchObject({ type: "table", title: "Textes les moins originaux", rows: [{ label: XSS, values: [42, 2] }, { label: "Texte solide", values: [92, null] }] });
    expect(byId["t-table-pages"]).toMatchObject({ rows: [{ label: "https://plein.com/page-dupliquee", values: [1, 55] }] });
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Guide");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("EXTRAIT-SECRET");
    expect(html).toContain("42/100");
    expect(html).toContain("État actuel");
  });

  it("le résumé IA reçoit des chiffres seulement : ni titre de texte, ni adresse de page", async () => {
    const { blocks } = await build("PLEIN");
    const figures = summary.buildSummaryFigures(blocks);
    expect(figures.length).toBeGreaterThan(0);
    expect(figures.every((f) => f.source === "originality")).toBe(true);
    const json = JSON.stringify(figures);
    expect(json).not.toContain("Guide");
    expect(json).not.toContain("plein.com");
    expect(json).not.toContain("EXTRAIT-SECRET");
    const vide = summary.buildSummaryFigures((await build("VIDE")).blocks);
    expect(vide).toEqual([]);
  });
});
