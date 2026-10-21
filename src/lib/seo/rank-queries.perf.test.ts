import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDemoRankData } from "@/lib/seo/rank-demo-data";
import { buildLandscapeView } from "@/lib/seo/rank-metrics";

/**
 * Banc de volume des lectures Positions : 500 mots-clés x 2 appareils x 52 semaines (52 000 relevés) insérés en masse dans une
 * base SQLite temporaire (migrations réelles), puis lecture du jeu de données et calcul de la vue Paysage.
 *
 * NON exécuté par défaut (l'insertion des 52 000 relevés prend une vingtaine de secondes) :
 *   SEO_PERF=1 npx vitest run src/lib/seo/rank-queries.perf.test.ts
 * Mesures de référence : lecture + calcul en moins de 0,2 s (28 jours) et 0,25 s (12 mois), vue d'ensemble 0,1 s, bloc 0,12 s ;
 * le Paysage et la vue d'ensemble lisent en plus `results` des semaines affichées pour la part de voix (voir le test dédié).
 *   SEO_PERF_MAX_MS  seuil de chaque mesure (défaut 4000 ms, volontairement large : machine chargée, disque lent).
 * Les temps sont AFFICHÉS (console.info, autorisé ici seulement).
 */
const ENABLED = process.env.SEO_PERF === "1";
const LIMIT_MS = Number(process.env.SEO_PERF_MAX_MS ?? 4000);
const KEYWORDS = 500;
const WEEKS = 52;
const NOW = new Date("2026-10-21T12:00:00Z");

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/rank-queries");
let siteId = "";

beforeAll(async () => {
  if (!ENABLED) return;
  dir = mkdtempSync(join(tmpdir(), "mc-rank-perf-"));
  const url = `file:${join(dir, "perf.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/rank-queries");

  const site = await db.prisma.site.create({ data: { name: "Perf", domain: "perf.com", scopeValue: "perf.com", country: "ci", language: "fr" } });
  siteId = site.id;
  const data = buildDemoRankData({ keywordCount: KEYWORDS, weeks: WEEKS });
  const chunked = async <T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) => {
    for (let i = 0; i < rows.length; i += 1000) await write(rows.slice(i, i + 1000));
  };
  await chunked(data.keywords, (c) => db.prisma.seoKeyword.createMany({ data: c.map((k) => ({ ...k, siteId, siteDomain: "perf.com", seoSiteId: siteId })) }));
  const started = Date.now();
  await chunked(data.checks, (c) => db.prisma.seoRankCheck.createMany({ data: c.map((r) => ({ ...r, siteId })) }));
  await chunked(data.metrics, (c) => db.prisma.seoKeywordMetric.createMany({ data: c }));
  await db.prisma.siteCompetitor.createMany({ data: data.competitors.map((c) => ({ ...c, siteId })) });
  console.info(`[perf positions] insertion de ${data.checks.length} relevés : ${Date.now() - started} ms`);
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!ENABLED)("volume des lectures Positions", () => {
  async function measure(label: string, search: string, expectedRows: number) {
    const ctx = await q.loadRankContext(siteId, new URLSearchParams(search), NOW);
    if (!ctx) throw new Error("contexte attendu");
    const t0 = performance.now();
    const ds = await q.loadRankDataset(ctx);
    const t1 = performance.now();
    const view = buildLandscapeView(ds);
    const t2 = performance.now();
    console.info(`[perf positions] ${label} : ${ds.points.length} relevés, lecture ${Math.round(t1 - t0)} ms, calcul ${Math.round(t2 - t1)} ms`);
    expect(ds.keywords).toHaveLength(KEYWORDS);
    expect(ds.points.length).toBeGreaterThanOrEqual(expectedRows);
    expect(view.checkedKeywords).toBe(KEYWORDS);
    expect(t1 - t0 + (t2 - t1)).toBeLessThan(LIMIT_MS);
  }

  it("28 jours avec comparaison (fenêtre de 98 jours)", async () => {
    await measure("28 j", "", 500 * 14);
  });

  it("12 mois (52 semaines)", async () => {
    await measure("12 mois", "periode=12m", 500 * 50);
  });

  it("vue d'ensemble avec concurrents : `results` des semaines affichées", async () => {
    const ctx = await q.loadRankContext(siteId, new URLSearchParams(), NOW);
    const t0 = performance.now();
    const view = await q.loadOverviewView(ctx!);
    const ms = performance.now() - t0;
    console.info(`[perf positions] vue d'ensemble : ${Math.round(ms)} ms`);
    expect(view.rows).toHaveLength(KEYWORDS);
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it("Paysage avec concurrents : part de voix = lecture de `results` des semaines des périodes (28 j : 8 semaines ; 12 mois : 52 semaines)", async () => {
    for (const [label, search] of [["28 j", ""], ["12 mois", "periode=12m"]] as const) {
      const ctx = await q.loadRankContext(siteId, new URLSearchParams(search), NOW);
      expect(ctx?.site.competitors.length).toBeGreaterThan(0);
      const t0 = performance.now();
      const view = await q.loadLandscapeView(ctx!);
      const ms = performance.now() - t0;
      console.info(`[perf positions] Paysage avec part de voix (${label}) : ${Math.round(ms)} ms, part de voix ${view.shareOfVoice?.value ?? "—"} %`);
      expect(view.shareOfVoice).not.toBeNull();
      expect(view.checkedKeywords).toBe(KEYWORDS);
      expect(ms).toBeLessThan(LIMIT_MS);
    }
  });

  it("bloc du tableau de bord", async () => {
    const t0 = performance.now();
    const blocks = await q.loadSiteRankBlocks([siteId], NOW);
    const ms = performance.now() - t0;
    console.info(`[perf positions] bloc du tableau de bord : ${Math.round(ms)} ms`);
    expect(blocks.get(siteId)?.checkedKeywords).toBe(KEYWORDS);
    expect(ms).toBeLessThan(LIMIT_MS);
  });
});
