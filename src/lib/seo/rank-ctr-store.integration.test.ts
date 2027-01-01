import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { standardCurvePoints } from "@/lib/seo/rank-ctr";
import { buildDemoRankData } from "@/lib/seo/rank-demo-data";
import { buildLandscapeView } from "@/lib/seo/rank-metrics";

/**
 * Courbe de taux de clic calibrée et trafic estimé d'après les impressions, contre une VRAIE base SQLite temporaire (migrations
 * réelles) : recalcul et enregistrement (`SeoCtrCurve`), recalcul à la demande au-delà de 7 jours, repli standard sans données ou en
 * cas d'erreur, demande lue dans `GscQueryDay`, et non-régression des écrans quand ces tables sont vides.
 */

let dir: string;
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/seo/rank-ctr-store");
let q: typeof import("@/lib/seo/rank-queries");

const NOW = new Date("2026-10-21T12:00:00Z");
const DAY_MS = 86_400_000;
const LAST_GSC_DAY = "2026-10-18";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-ctr-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  store = await import("@/lib/seo/rank-ctr-store");
  q = await import("@/lib/seo/rank-queries");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const savedEnv = { login: process.env.DATAFORSEO_LOGIN, password: process.env.DATAFORSEO_PASSWORD };

beforeEach(async () => {
  process.env.DATAFORSEO_LOGIN = "login-de-test";
  process.env.DATAFORSEO_PASSWORD = "secret-de-test";
  await db.prisma.seoCtrCurve.deleteMany();
  await db.prisma.gscRow.deleteMany();
  await db.prisma.gscQueryDay.deleteMany();
  await db.prisma.seoSyncRun.deleteMany();
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeywordMetric.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedEnv.login === undefined) delete process.env.DATAFORSEO_LOGIN;
  else process.env.DATAFORSEO_LOGIN = savedEnv.login;
  if (savedEnv.password === undefined) delete process.env.DATAFORSEO_PASSWORD;
  else process.env.DATAFORSEO_PASSWORD = savedEnv.password;
});

const addSite = (name: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", language: "fr", ...extra } });

interface GscInput {
  query: string;
  device: "DESKTOP" | "MOBILE" | "TABLET";
  position: number;
  clicks: number;
  impressions: number;
  date?: string;
  page?: string;
}

async function addGscRows(siteId: string, rows: GscInput[]) {
  await db.prisma.gscRow.createMany({
    data: rows.map((r, i) => ({
      siteId,
      date: r.date ?? LAST_GSC_DAY,
      query: r.query,
      page: r.page ?? `https://site.com/page-${i}`,
      country: "civ",
      device: r.device,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.impressions > 0 ? r.clicks / r.impressions : 0,
      position: r.position,
    })),
  });
}

/** Échantillon type : bureau et mobile calibrés en position 1, bureau en position 2 ; une requête de marque ; du bruit hors fenêtre. */
async function addSample(siteId: string) {
  await addGscRows(siteId, [
    { query: "location abidjan", device: "DESKTOP", position: 1.2, clicks: 200, impressions: 1000 },
    { query: "appartement cocody", device: "DESKTOP", position: 2.4, clicks: 80, impressions: 1000 },
    { query: "location abidjan", device: "MOBILE", position: 0.9, clicks: 60, impressions: 300 },
    { query: "location abidjan", device: "TABLET", position: 1, clicks: 50, impressions: 500 },
    { query: "Immotopía avis", device: "DESKTOP", position: 1, clicks: 900, impressions: 1000 }, // marque : exclue
    { query: "studio plateau", device: "DESKTOP", position: 25, clicks: 1, impressions: 5000 }, // au-delà de 20,5 : exclue
    { query: "villa bingerville", device: "DESKTOP", position: 3, clicks: 2000, impressions: 5000, date: "2026-07-01" }, // hors des 90 jours
  ]);
}

const isNonIncreasing = (values: readonly number[]): boolean => values.every((v, i) => i === 0 || v <= values[i - 1] + 1e-12);

describe("recomputeCtrCurves", () => {
  it("calcule et enregistre les trois courbes (marque exclue, 90 jours, position ≤ 20,5) ; un nouveau calcul met à jour", async () => {
    const site = await addSite("Immo", { brandTerms: JSON.stringify(["immotopia"]) });
    await addSample(site.id);

    const curves = await store.recomputeCtrCurves(site.id, NOW);
    expect(curves).not.toBeNull();
    expect(curves!.all).toMatchObject({ calibrated: true, sampleImpressions: 1000 + 300 + 500 + 1000, computedAt: NOW.toISOString() });
    expect(curves!.desktop).toMatchObject({ calibrated: true, sampleImpressions: 2000 });
    expect(curves!.mobile).toMatchObject({ calibrated: true, sampleImpressions: 300 });
    // Sans la requête de marque, le bureau capte ~20 % en position 1 (et non ~55 %).
    expect(curves!.desktop.points[0]).toBeLessThan(0.25);
    expect(curves!.desktop.points[0]).toBeGreaterThan(0.15);
    for (const c of Object.values(curves!)) {
      expect(c.points).toHaveLength(20);
      expect(isNonIncreasing(c.points)).toBe(true);
    }

    const rows = await db.prisma.seoCtrCurve.findMany({ where: { siteId: site.id }, orderBy: { device: "asc" } });
    expect(rows.map((r) => r.device)).toEqual(["all", "desktop", "mobile"]);
    expect(rows.find((r) => r.device === "desktop")).toMatchObject({ sampleImpressions: 2000, computedAt: NOW });
    expect(JSON.parse(rows[0].points)).toEqual(curves!.all.points);

    const later = new Date(NOW.getTime() + DAY_MS);
    await store.recomputeCtrCurves(site.id, later);
    expect(await db.prisma.seoCtrCurve.count({ where: { siteId: site.id } })).toBe(3);
    expect((await db.prisma.seoCtrCurve.findFirst({ where: { siteId: site.id, device: "all" } }))?.computedAt).toEqual(later);
  });

  it("brandTerms illisible : aucune requête n'est classée de marque", async () => {
    const site = await addSite("Illisible", { brandTerms: "[pas du json" });
    await addSample(site.id);
    const curves = await store.recomputeCtrCurves(site.id, NOW);
    expect(curves!.desktop.sampleImpressions).toBe(3000);
    expect(curves!.desktop.points[0]).toBeGreaterThan(0.3);
  });

  it("purge Search Console en cours : rien n'est écrit", async () => {
    const site = await addSite("Purge");
    await addSample(site.id);
    await db.prisma.seoSyncRun.create({ data: { siteId: site.id, source: "GSC", kind: "BACKFILL", attempts: 0 } });
    expect(await store.recomputeCtrCurves(site.id, NOW)).toBeNull();
    expect(await db.prisma.seoCtrCurve.count()).toBe(0);
    expect((await store.loadCtrCurve(site.id, "all", NOW)).calibrated).toBe(false);
  });

  it("recomputeAllCtrCurves : chaque site non archivé, l'échec d'un site n'arrête pas les autres", async () => {
    const a = await addSite("Alpha");
    const b = await addSite("Beta");
    await addSite("Archive", { archivedAt: NOW });
    await addSample(a.id);
    const result = await store.recomputeAllCtrCurves(NOW);
    expect(result).toEqual({ sites: 2, calibrated: 1, skipped: 0, failed: 0 });
    expect(await db.prisma.seoCtrCurve.count({ where: { siteId: b.id } })).toBe(3);
    expect((await db.prisma.seoCtrCurve.findFirst({ where: { siteId: b.id, device: "all" } }))?.sampleImpressions).toBe(0);
  });
});

describe("loadCtrCurve", () => {
  const flat = JSON.stringify(new Array(20).fill(0.5));
  const seed = (siteId: string, computedAt: Date) =>
    db.prisma.seoCtrCurve.createMany({ data: ["all", "desktop", "mobile"].map((device) => ({ siteId, device, points: flat, sampleImpressions: 9999, computedAt })) });

  it("courbe récente : lue telle quelle, sans recalcul", async () => {
    const site = await addSite("Recente");
    await addSample(site.id);
    const twoDaysAgo = new Date(NOW.getTime() - 2 * DAY_MS);
    await seed(site.id, twoDaysAgo);
    const curve = await store.loadCtrCurve(site.id, "all", NOW);
    expect(curve).toMatchObject({ device: "all", sampleImpressions: 9999, calibrated: true, computedAt: twoDaysAgo.toISOString() });
    expect(curve.points).toEqual(new Array(20).fill(0.5));
    // Rien n'a été réécrit en base.
    expect(await db.prisma.seoCtrCurve.findFirst({ where: { siteId: site.id, device: "all" } })).toMatchObject({ sampleImpressions: 9999, computedAt: twoDaysAgo });
  });

  it("courbe de plus de 7 jours : recalculée à la demande et enregistrée", async () => {
    const site = await addSite("Ancienne");
    await addSample(site.id);
    await seed(site.id, new Date(NOW.getTime() - 8 * DAY_MS));
    const curve = await store.loadCtrCurve(site.id, "desktop", NOW);
    expect(curve).toMatchObject({ device: "desktop", sampleImpressions: 3000, computedAt: NOW.toISOString(), calibrated: true });
    expect((await db.prisma.seoCtrCurve.findFirst({ where: { siteId: site.id, device: "desktop" } }))?.computedAt).toEqual(NOW);
  });

  it("courbe absente (purge Search Console) : recalculée à la demande", async () => {
    const site = await addSite("Purgee");
    await addSample(site.id);
    const curve = await store.loadCtrCurve(site.id, "mobile", NOW);
    expect(curve).toMatchObject({ device: "mobile", sampleImpressions: 300, calibrated: true });
    expect(await db.prisma.seoCtrCurve.count({ where: { siteId: site.id } })).toBe(3);
  });

  it("sans données Search Console : courbe standard (enregistrée, échantillon 0)", async () => {
    const site = await addSite("Vide");
    const curve = await store.loadCtrCurve(site.id, "all", NOW);
    expect(curve).toMatchObject({ calibrated: false, sampleImpressions: 0 });
    expect(curve.points).toEqual(standardCurvePoints());
    expect((await db.prisma.seoCtrCurve.findFirst({ where: { siteId: site.id, device: "all" } }))?.sampleImpressions).toBe(0);
  });

  it("erreur de lecture : courbe standard, jamais d'exception", async () => {
    const site = await addSite("Panne");
    vi.spyOn(db.prisma.seoCtrCurve, "findMany").mockRejectedValue(new Error("base indisponible"));
    const curve = await store.loadCtrCurve(site.id, "all", NOW);
    expect(curve).toEqual(store.standardCtrCurve("all"));
    expect((await store.loadStoredCtrCurves([site.id])).size).toBe(0);
  });

  it("site inconnu : courbe standard", async () => {
    expect((await store.loadCtrCurve("inconnu", "desktop", NOW)).points).toEqual(standardCurvePoints());
  });

  it("deux affichages simultanés du même site : un seul recalcul ; l'échec libère la place pour le suivant", async () => {
    const site = await addSite("Simultane");
    await addSample(site.id);
    const aggregate = vi.spyOn(db.prisma.gscRow, "aggregate");
    const [a, b] = await Promise.all([store.loadCtrCurves(site.id, NOW), store.loadCtrCurves(site.id, NOW)]);
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(b).toEqual(a);

    // Recalcul en échec : les appelants simultanés reçoivent la courbe standard, puis un nouvel appel recalcule.
    await db.prisma.seoCtrCurve.deleteMany();
    aggregate.mockRejectedValueOnce(new Error("base indisponible"));
    const [c, d] = await Promise.all([store.loadCtrCurves(site.id, NOW), store.loadCtrCurves(site.id, NOW)]);
    expect(c.all).toEqual(store.standardCtrCurve("all"));
    expect(d.all).toEqual(store.standardCtrCurve("all"));
    expect(aggregate).toHaveBeenCalledTimes(2);
    const again = await store.loadCtrCurves(site.id, NOW);
    expect(aggregate).toHaveBeenCalledTimes(3);
    expect(again.all.computedAt).toBe(NOW.toISOString());
  });

  it("avec des termes de marque : au plus CTR_SAMPLE_MAX_ROWS lignes lues, les plus visibles d'abord", async () => {
    const site = await addSite("Gros", { brandTerms: JSON.stringify(["marquexyz"]) });
    const max = store.CTR_SAMPLE_MAX_ROWS;
    // max requêtes à 2 impressions + une seule à 1 impression (la moins visible, donc écartée).
    const rows: GscInput[] = Array.from({ length: max + 1 }, (_, i) => ({ query: `requete ${i}`, device: "DESKTOP", position: 1, clicks: 0, impressions: i === max ? 1 : 2 }));
    for (let i = 0; i < rows.length; i += 1000) await addGscRows(site.id, rows.slice(i, i + 1000));
    const curves = await store.recomputeCtrCurves(site.id, NOW);
    expect(curves!.all.sampleImpressions).toBe(max * 2);
  }, 60_000);
});

// ─────────────────────────────────────────────────────────────
// Écrans Positions : demande d'après les impressions et non-régression
// ─────────────────────────────────────────────────────────────

/** Jeu de démonstration SANS métriques (aucun volume connu, comme en Côte d'Ivoire), relevés mobile seulement. */
async function addRankSite(name: string) {
  const site = await addSite(name);
  const data = buildDemoRankData({ keywordCount: 6 });
  await db.prisma.seoKeyword.createMany({ data: data.keywords.map((k) => ({ ...k, id: `${name}-${k.id}`, siteId: site.id, siteDomain: data.site.domain, seoSiteId: site.id })) });
  await db.prisma.seoRankCheck.createMany({
    data: data.checks.filter((c) => c.device === "mobile").map((c) => ({ ...c, keywordId: `${name}-${c.keywordId}`, siteId: site.id })),
  });
  const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
  return { site, data, ctx: ctx! };
}

describe("écrans Positions : trafic estimé sans volume", () => {
  it("tables Search Console vides : mêmes chiffres qu'avant (courbe standard, aucun trafic sans volume)", async () => {
    const { ctx } = await addRankSite("Avant");
    const view = await q.loadLandscapeView(ctx);
    const legacy = buildLandscapeView(await q.loadRankDataset(ctx));
    expect(view.visibility).toEqual(legacy.visibility);
    expect(view.estimatedTraffic).toEqual(legacy.estimatedTraffic);
    expect(view.estimatedTraffic.value).toBeNull();
    expect(view.ctrCurve).toEqual({ source: "standard", device: null, sampleImpressions: 0, computedAt: null });
    expect(view.demandCoverage).toEqual({ keywords: 6, withVolume: 0, fromImpressions: 0, withoutDemand: 6 });
  });

  it("impressions de la requête exacte (28 derniers jours de données) : trafic estimé non nul, signalé ; bloc du tableau de bord identique", async () => {
    const { site, data, ctx } = await addRankSite("Apres");
    const [first, second] = data.keywords;
    // 28 jours de données : du 21/09 au 18/10 inclus (dernier jour importé) ; le 20/09 est hors fenêtre.
    await db.prisma.gscQueryDay.createMany({
      data: [
        { siteId: site.id, date: LAST_GSC_DAY, query: first.query, clicks: 3, impressions: 200, positionSum: 600 },
        { siteId: site.id, date: "2026-09-21", query: first.query, clicks: 1, impressions: 80, positionSum: 240 },
        { siteId: site.id, date: "2026-09-20", query: first.query, clicks: 9, impressions: 9000, positionSum: 9000 },
        { siteId: site.id, date: "2026-10-01", query: second.query, clicks: 0, impressions: 28, positionSum: 300 },
        { siteId: site.id, date: "2026-10-01", query: "requete non suivie", clicks: 0, impressions: 5000, positionSum: 5000 },
      ],
    });

    const demand = (await q.loadImpressionDemand([site.id], [first.query, second.query])).get(site.id);
    expect(demand?.get(first.query)).toBe(Math.round((280 * 30.4) / 28)); // 304
    expect(demand?.get(second.query)).toBe(Math.round((28 * 30.4) / 28)); // 30

    const view = await q.loadLandscapeView(ctx);
    expect(view.demandCoverage).toEqual({ keywords: 6, withVolume: 0, fromImpressions: 2, withoutDemand: 4 });
    const ds = await q.loadEstimatedRankDataset(ctx);
    expect(ds.demand).toEqual({ [`Apres-${first.id}`]: 304, [`Apres-${second.id}`]: 30 });
    const legacy = buildLandscapeView(await q.loadRankDataset(ctx));
    expect(view.visibility.value).toBe(legacy.visibility.value); // poids de visibilité inchangés
    const ranked = view.bestKeywords.filter((k) => k.impressionDemand !== undefined);
    for (const k of ranked) expect(k.estimatedTraffic).not.toBeNull();
    expect(view.estimatedTraffic.value).toBe(buildLandscapeView(ds).estimatedTraffic.value);

    const overview = await q.loadOverviewView(ctx);
    expect(overview.rows.find((r) => r.keywordId === `Apres-${first.id}`)).toMatchObject({ impressionDemand: 304 });

    const block = (await q.loadSiteRankBlocks([site.id], NOW)).get(site.id);
    expect(block?.estimatedTraffic).toBe(view.estimatedTraffic.value);
    expect(block?.visibilityPct).toBe(view.visibility.value);
  });

  it("courbe calibrée enregistrée : utilisée par la vue et par le bloc du tableau de bord", async () => {
    const { site, ctx } = await addRankSite("Calibre");
    const low = standardCurvePoints().map((v) => v / 3);
    await db.prisma.seoCtrCurve.createMany({
      data: [
        { siteId: site.id, device: "all", points: JSON.stringify(standardCurvePoints()), sampleImpressions: 0, computedAt: NOW },
        { siteId: site.id, device: "desktop", points: JSON.stringify(standardCurvePoints()), sampleImpressions: 0, computedAt: NOW },
        { siteId: site.id, device: "mobile", points: JSON.stringify(low), sampleImpressions: 4321, computedAt: NOW },
      ],
    });
    const view = await q.loadLandscapeView(ctx);
    const legacy = buildLandscapeView(await q.loadRankDataset(ctx));
    expect(view.ctrCurve).toEqual({ source: "calibrated", device: "mobile", sampleImpressions: 4321, computedAt: NOW.toISOString() });
    if (legacy.visibility.value !== null && legacy.visibility.value > 0) expect(view.visibility.value).toBeLessThan(legacy.visibility.value);
    const block = (await q.loadSiteRankBlocks([site.id], NOW)).get(site.id);
    expect(block?.visibilityPct).toBe(view.visibility.value);
  });
});
