import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDemoRankData, type DemoRankData } from "@/lib/seo/rank-demo-data";
import { buildLandscapeView, weeklyIndicators } from "@/lib/seo/rank-metrics";
import { parseRankResults } from "@/lib/seo/rank-types";

/**
 * Lectures des écrans Positions contre une VRAIE base SQLite temporaire (migrations réelles) :
 * contexte et états vides, cinq vues sur le jeu de démonstration, bloc du tableau de bord, et surtout la discipline de lecture
 * (jamais `results` sauf pour les concurrents d'une seule semaine ; nombre de requêtes indépendant du volume).
 */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/rank-queries");

const NOW = new Date("2026-10-21T12:00:00Z"); // mercredi ; dernière semaine de relevés : lundi 2026-10-19
const LAST_WEEK = "2026-10-19";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rank-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/rank-queries");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const savedEnv = { login: process.env.DATAFORSEO_LOGIN, password: process.env.DATAFORSEO_PASSWORD };
function setConfigured(on: boolean) {
  if (on) {
    process.env.DATAFORSEO_LOGIN = "login-de-test";
    process.env.DATAFORSEO_PASSWORD = "secret-de-test";
  } else {
    delete process.env.DATAFORSEO_LOGIN;
    delete process.env.DATAFORSEO_PASSWORD;
  }
}

beforeEach(async () => {
  setConfigured(true);
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeywordMetric.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
  await db.prisma.siteCompetitor.deleteMany();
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

async function chunked<T>(rows: T[], size: number, write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}

/** Insère le jeu de démonstration pour un site (métriques et concurrents en option : leurs clés sont uniques sur toute la base). */
async function insertDemo(siteId: string, data: DemoRankData, opts: { metrics?: boolean; competitors?: boolean; devices?: ("mobile" | "desktop")[] } = {}) {
  const { metrics = true, competitors = true, devices = ["mobile", "desktop"] } = opts;
  await db.prisma.seoKeyword.createMany({
    data: data.keywords.map((k) => ({ ...k, siteId, siteDomain: data.site.domain, seoSiteId: siteId })),
  });
  await chunked(
    data.checks.filter((c) => devices.includes(c.device)),
    500,
    (chunk) => db.prisma.seoRankCheck.createMany({ data: chunk.map((c) => ({ ...c, siteId })) }),
  );
  if (metrics) await chunked(data.metrics, 500, (chunk) => db.prisma.seoKeywordMetric.createMany({ data: chunk }));
  if (competitors) await db.prisma.siteCompetitor.createMany({ data: data.competitors.map((c) => ({ ...c, siteId })) });
}

/** Les ids du jeu de démonstration sont uniques : on les préfixe par site pour en insérer plusieurs. */
function demoFor(siteTag: string, options: Parameters<typeof buildDemoRankData>[0] = {}): DemoRankData {
  const data = buildDemoRankData(options);
  return {
    ...data,
    keywords: data.keywords.map((k) => ({ ...k, id: `${siteTag}-${k.id}` })),
    checks: data.checks.map((c) => ({ ...c, keywordId: `${siteTag}-${c.keywordId}` })),
  };
}

type FindManyArgs = { select?: Record<string, boolean>; where?: Record<string, unknown> } | undefined;

describe("loadRankContext", () => {
  it("site introuvable : null", async () => {
    expect(await q.loadRankContext("inconnu", new URLSearchParams(), NOW)).toBeNull();
  });

  it("aucun mot-clé suivi : no-keywords (propositions et écartés ne comptent pas)", async () => {
    const site = await addSite("Vide");
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "propose", status: "PROPOSED" } });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx).toMatchObject({ empty: "no-keywords", trackedKeywords: 0, latestWeekAny: null, banners: [] });
    expect(ctx?.settings).toMatchObject({ device: "mobile", locationCode: 2384, tags: [] });
    expect(ctx?.options.locations).toEqual([{ code: 2384, label: "Côte d'Ivoire" }]); // lieu par défaut même sans données
    expect(ctx?.options.devicesWithData).toEqual([]);
  });

  it("mots-clés sans relevé : not-configured / cap-reached / first-check-pending et bandeaux", async () => {
    const site = await addSite("Neuf");
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "a", status: "TRACKED" } });

    setConfigured(false);
    let ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx).toMatchObject({ empty: "not-configured", banners: ["not-configured"], trackedKeywords: 1 });

    setConfigured(true);
    ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx).toMatchObject({ empty: "first-check-pending", banners: [] });
    expect(ctx?.spend).toMatchObject({ paused: false, configured: true, capUsd: 50 });

    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp", costUsd: 50, createdAt: NOW } });
    ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx).toMatchObject({ empty: "cap-reached", banners: ["cap-reached"] });
    expect(ctx?.spend.paused).toBe(true);
  });

  it("site archivé : bandeau, chiffres toujours calculables", async () => {
    const site = await addSite("Ancien", { archivedAt: new Date("2026-01-01") });
    const data = demoFor("a", { keywordCount: 5 });
    await insertDemo(site.id, data);
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx?.banners).toEqual(["archived"]);
    expect(ctx?.empty).toBeNull();
    expect((await q.loadLandscapeView(ctx!)).checkedKeywords).toBe(5);
  });

  it("jeu de démonstration : réglages par défaut, options, période", async () => {
    const site = await addSite("Demo");
    const data = demoFor("d");
    await insertDemo(site.id, data);
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx).not.toBeNull();
    expect(ctx?.empty).toBeNull();
    expect(ctx?.trackedKeywords).toBe(60);
    expect(ctx?.latestWeekAny).toBe(LAST_WEEK);
    expect(ctx?.settings.device).toBe("mobile"); // égalité entre appareils : mobile
    expect(ctx?.settings.locationCode).toBe(2384);
    expect(ctx?.settings.period.current).toEqual({ from: "2026-09-24", to: "2026-10-21" });
    expect(ctx?.options.devicesWithData).toEqual(["mobile", "desktop"]);
    expect(ctx?.options.tags).toEqual([...new Set(data.keywords.flatMap((k) => JSON.parse(k.tags) as string[]))].sort());
    expect(ctx?.site.competitors.map((c) => c.domain)).toEqual(["concurrent-a.com", "concurrent-b.com", "concurrent-c.com"]);
    const all = await q.loadRankContext(site.id, new URLSearchParams("periode=all"), NOW);
    expect(all?.settings.period.current.from).toBe("2026-07-20"); // plus ancienne semaine du site
    expect(all?.settings.period.previous).toBeNull();
  });

  it("appareil par défaut : celui du relevé le plus récent ; lieu par défaut : le pays du site, sinon le plus relevé", async () => {
    const site = await addSite("Mobile", { country: "fr" }); // fr = lieu 2250, mais les relevés sont au lieu 2384
    const data = demoFor("m", { keywordCount: 4 });
    await insertDemo(site.id, data, { devices: ["desktop"] });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx?.settings).toMatchObject({ device: "desktop", locationCode: 2384 });
    expect(ctx?.options.locations.map((l) => l.code).sort()).toEqual([2250, 2384]);
    expect(ctx?.options.devicesWithData).toEqual(["desktop"]);

    // appareil explicite sans relevé : écran vide « pas de données pour ces réglages », vues valides
    const noData = await q.loadRankContext(site.id, new URLSearchParams("appareil=mobile"), NOW);
    expect(noData?.settings.device).toBe("mobile");
    expect(noData?.empty).toBe("no-data-for-settings");
    const view = await q.loadLandscapeView(noData!);
    expect(view).toMatchObject({ week: null, checkedKeywords: 0, trackedKeywords: 4 });
    expect((await q.loadPagesView(noData!)).pages).toEqual([]);
    expect((await q.loadCannibalizationView(noData!)).healthPct).toBeNull();
    expect((await q.loadSerpFeaturesView(noData!)).checkedKeywords).toBe(0);
    expect((await q.loadOverviewView(noData!)).rows.every((r) => !r.checked)).toBe(true);
  });

  it("lieu sans relevé ou étiquette inconnue : no-data-for-settings ; le lieu demandé reste proposé", async () => {
    const site = await addSite("Lieux");
    await insertDemo(site.id, demoFor("l", { keywordCount: 6 }));
    const lieu = await q.loadRankContext(site.id, new URLSearchParams("lieu=2250"), NOW);
    expect(lieu?.empty).toBe("no-data-for-settings");
    expect(lieu?.options.locations.some((l) => l.code === 2250 && l.label === "France")).toBe(true);
    expect((await q.loadLandscapeView(lieu!)).trackedKeywords).toBe(0);
    const tag = await q.loadRankContext(site.id, new URLSearchParams("etiquettes=inexistante"), NOW);
    expect(tag?.empty).toBe("no-data-for-settings");
    const inconnu = await q.loadRankContext(site.id, new URLSearchParams("lieu=0"), NOW);
    expect(inconnu?.options.locations.find((l) => l.code === 0)?.label).toBe("Lieu inconnu (historique)");
  });
});

describe("les cinq vues sur le jeu de démonstration", () => {
  async function setup() {
    const site = await addSite("Vues");
    const data = demoFor("v");
    await insertDemo(site.id, data);
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    if (!ctx) throw new Error("contexte attendu");
    return { site, data, ctx };
  }

  it("Paysage", async () => {
    const { ctx } = await setup();
    const view = await q.loadLandscapeView(ctx);
    expect(view.week).toBe(LAST_WEEK);
    expect(view.trackedKeywords).toBe(60);
    expect(view.checkedKeywords).toBe(60);
    expect(view.distribution.checked).toBe(60);
    expect(view.distribution.buckets.reduce((s, b) => s + b.count, view.distribution.unranked)).toBe(60);
    expect(view.visibility.value).not.toBeNull();
    expect(view.visibility.sparkline).toHaveLength(4); // lundis 09-28, 10-05, 10-12, 10-19
    expect(view.visibility.previousSparkline).toHaveLength(4);
    expect(view.visibility.previous).not.toBeNull();
    expect(view.variations.map((v) => v.referenceWeek)).toEqual(["2026-10-12", "2026-09-21", "2026-07-20"]);
    expect(view.summary.length).toBeGreaterThanOrEqual(2);
    expect(view.summary.length).toBeLessThanOrEqual(5);
    expect(view.bestKeywords.length).toBeLessThanOrEqual(10);
    expect(view.landingPages.length).toBeGreaterThan(0);
    expect(Object.values(view.moves).reduce((a, b) => a + b, 0)).toBe(60);
  });

  it("Paysage : la valeur du bloc du tableau de bord est la même que celle de la vue", async () => {
    const { site, ctx } = await setup();
    const ds = await q.loadRankDataset(ctx);
    const view = buildLandscapeView(ds);
    const block = (await q.loadSiteRankBlocks([site.id], NOW)).get(site.id);
    const weekly = weeklyIndicators(ds);
    expect(block).toMatchObject({
      siteId: site.id,
      hasData: true,
      trackedKeywords: 60,
      lastWeek: LAST_WEEK,
      device: "mobile",
      visibilityPct: view.visibility.value,
      previousVisibilityPct: weekly[weekly.length - 2].visibilityPct,
      averagePosition: weekly[weekly.length - 1].averagePosition, // ancienne moyenne pénalisée, conservée pour les lecteurs hors Positions
      observedAveragePosition: view.averagePosition.value, // moyenne affichée : classés seulement
      estimatedTraffic: view.estimatedTraffic.value,
      checkedKeywords: 60,
    });
    expect(block?.sparkline).toHaveLength(12);
    expect(block?.sparkline[11]).toBe(view.visibility.value);
  });

  it("Vue d'ensemble : une ligne par mot-clé suivi, positions des concurrents, propositions et écartés", async () => {
    const { site, data, ctx } = await setup();
    await db.prisma.seoKeyword.createMany({
      data: [
        { siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "idee agent", status: "PROPOSED", reason: "Volume élevé", page: "/tarifs" },
        { siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "ecarte", status: "REJECTED" },
      ],
    });
    const view = await q.loadOverviewView(ctx);
    expect(view.rows).toHaveLength(60);
    expect(view.week).toBe(LAST_WEEK);
    expect(view.series).toHaveLength(4);
    expect(view.proposals).toEqual([expect.objectContaining({ query: "idee agent", reason: "Volume élevé", page: "/tarifs" })]);
    expect(view.competitors.map((c) => c.domain)).toEqual(["concurrent-a.com", "concurrent-b.com", "concurrent-c.com"]);

    // Les positions des concurrents viennent du JSON compact de la dernière semaine (appareil mobile).
    const expected = new Map<string, number>();
    for (const c of data.checks.filter((x) => x.device === "mobile" && x.weekStart === LAST_WEEK)) {
      const rank = parseRankResults(c.results).find(([, d]) => d === "concurrent-b.com")?.[0];
      if (rank !== undefined) expected.set(c.keywordId, rank);
    }
    expect(expected.size).toBeGreaterThan(10);
    for (const row of view.rows) expect(row.competitorPositions["concurrent-b.com"]).toBe(expected.get(row.keywordId) ?? null);
  });

  it("Pages, Cannibalisation, Éléments SERP", async () => {
    const { ctx } = await setup();
    const pages = await q.loadPagesView(ctx);
    expect(pages.week).toBe(LAST_WEEK);
    expect(pages.targets).toHaveLength(60);
    expect(Object.values(pages.states).reduce((a, b) => a + b, 0)).toBe(60);
    expect(pages.states.match).toBeGreaterThan(0);
    expect(pages.states.mismatch).toBeGreaterThan(0);
    expect(pages.states["no-target"]).toBeGreaterThan(0);
    expect(pages.pages.length).toBeGreaterThan(0);

    const cannibal = await q.loadCannibalizationView(ctx);
    expect(cannibal.cannibalized.length).toBeGreaterThan(0);
    expect(cannibal.healthPct).toBeLessThan(100);
    expect(cannibal.cannibalized.every((k) => k.urls.length >= 2)).toBe(true);

    const serp = await q.loadSerpFeaturesView(ctx);
    expect(serp.checkedKeywords).toBe(60);
    expect(serp.matrix).toHaveLength(60);
    expect(serp.features.some((f) => f.present > 0 && f.owned > 0)).toBe(true);
  });

  it("étiquettes : un mot-clé est gardé s'il porte au moins l'une des étiquettes", async () => {
    const { data, site } = await setup();
    const tag = (JSON.parse(data.keywords.find((k) => JSON.parse(k.tags).length > 0)!.tags) as string[])[0];
    const ctx = await q.loadRankContext(site.id, new URLSearchParams({ etiquettes: tag }), NOW);
    const expected = data.keywords.filter((k) => (JSON.parse(k.tags) as string[]).includes(tag)).length;
    expect(expected).toBeLessThan(60);
    const view = await q.loadLandscapeView(ctx!);
    expect(view.trackedKeywords).toBe(expected);
    expect(view.checkedKeywords).toBe(expected);
  });

  it("un mot-clé sans lieu propre suit le pays du site ; un mot-clé d'un autre lieu est exclu", async () => {
    const site = await addSite("Pays"); // ci = 2384
    await db.prisma.seoKeyword.createMany({
      data: [
        { id: "k-site", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "sans lieu", status: "TRACKED", locationCode: null },
        { id: "k-fr", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "france", status: "TRACKED", locationCode: 2250 },
      ],
    });
    await db.prisma.seoRankCheck.createMany({
      data: [
        { siteId: site.id, keywordId: "k-site", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: LAST_WEEK, position: 3, url: "https://pays.com/" },
        { siteId: site.id, keywordId: "k-fr", device: "mobile", locationCode: 2250, languageCode: "fr", weekStart: LAST_WEEK, position: 9, url: "https://pays.com/fr" },
      ],
    });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx?.options.locations.map((l) => l.code).sort()).toEqual([2250, 2384]);
    const view = await q.loadOverviewView(ctx!);
    expect(view.rows.map((r) => r.keywordId)).toEqual(["k-site"]);
    const fr = await q.loadOverviewView((await q.loadRankContext(site.id, new URLSearchParams("lieu=2250"), NOW))!);
    expect(fr.rows.map((r) => r.keywordId)).toEqual(["k-fr"]);
  });

  it("même requête suivie dans deux lieux : chaque ligne porte son lieu propre (absent = lieu du site), propositions aussi", async () => {
    const site = await addSite("DeuxLieux"); // ci = 2384
    await db.prisma.seoKeyword.createMany({
      data: [
        { id: "d-site", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "agence web", status: "TRACKED", locationCode: null, placeKey: 0 },
        { id: "d-pays", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "agence seo", status: "TRACKED", locationCode: 2384, locationLabel: "Côte d'Ivoire", placeKey: 2384 },
        { id: "d-abj", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "agence web", status: "TRACKED", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 },
        { id: "p-site", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "idee", status: "PROPOSED" },
        { id: "p-abj", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "idee", status: "PROPOSED", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 },
      ],
    });
    await db.prisma.seoRankCheck.createMany({
      data: [
        { siteId: site.id, keywordId: "d-site", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: LAST_WEEK, position: 3 },
        { siteId: site.id, keywordId: "d-pays", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: LAST_WEEK, position: 5 },
        { siteId: site.id, keywordId: "d-abj", device: "mobile", locationCode: 1001, languageCode: "fr", weekStart: LAST_WEEK, position: 7 },
      ],
    });
    const ctx = (await q.loadRankContext(site.id, new URLSearchParams(), NOW))!;
    expect(ctx.site.placeName).toBe("Côte d'Ivoire");
    const view = await q.loadOverviewView(ctx);
    // Lieu du site : pas de lieu propre (le code explicite du pays du site compte comme le lieu du site).
    expect(view.rows.map((r) => `${r.keywordId}:${r.place ?? "site"}`).sort()).toEqual(["d-pays:site", "d-site:site"]);
    expect(view.proposals.map((p) => `${p.id}:${p.place ?? "site"}`).sort()).toEqual(["p-abj:Abidjan, Côte d'Ivoire", "p-site:site"]);
    const abj = await q.loadOverviewView((await q.loadRankContext(site.id, new URLSearchParams("lieu=1001"), NOW))!);
    expect(abj.rows.map((r) => [r.keywordId, r.query, r.place])).toEqual([["d-abj", "agence web", "Abidjan, Côte d'Ivoire"]]);
  });
});

describe("part de voix (site + concurrents suivis)", () => {
  const CI = 2384;
  const week = (siteId: string, keywordId: string, weekStart: string, position: number | null, results: [number, string][]) => ({
    siteId, keywordId, device: "mobile", locationCode: CI, languageCode: "fr", weekStart, position, url: position === null ? null : "https://partage.com/",
    results: JSON.stringify(results),
  });

  async function setupShare(withCompetitors: boolean) {
    const site = await addSite("Partage");
    if (withCompetitors) await db.prisma.siteCompetitor.createMany({ data: [{ siteId: site.id, domain: "concurrent-a.com" }, { siteId: site.id, domain: "concurrent-b.com" }] });
    await db.prisma.seoKeyword.createMany({
      data: ["k1", "k2"].map((id) => ({ id: `part-${id}`, siteId: site.id, seoSiteId: site.id, siteDomain: "partage.com", query: id === "k1" ? "mot un" : "mot deux", status: "TRACKED" })),
    });
    await db.prisma.seoKeywordMetric.createMany({
      data: [{ query: "mot un", locationCode: CI, languageCode: "fr", volume: 1000 }, { query: "mot deux", locationCode: CI, languageCode: "fr", volume: 1000 }],
    });
    await db.prisma.seoRankCheck.createMany({
      data: [
        // semaine précédente (09-21)
        week(site.id, "part-k1", "2026-09-21", 1, [[1, "partage.com"], [2, "concurrent-a.com"]]),
        // 10-12 : k2 absent du site ; sous-domaine du concurrent A en 1re position
        week(site.id, "part-k1", "2026-10-12", 1, [[1, "partage.com"], [2, "blog.concurrent-a.com"]]),
        week(site.id, "part-k2", "2026-10-12", null, [[1, "xconcurrent-a.com"]]),
        // dernière semaine
        week(site.id, "part-k1", "2026-10-19", 1, [[1, "partage.com"], [3, "concurrent-b.com"], [5, "concurrent-a.com"], [9, "concurrent-a.com"]]),
        week(site.id, "part-k2", "2026-10-19", 2, [[1, "concurrent-a.com"], [2, "partage.com"]]),
      ],
    });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    return { site, ctx: ctx! };
  }

  it("Paysage : valeur, comparaison et courbe lues en base", async () => {
    const { ctx } = await setupShare(true);
    const view = await q.loadLandscapeView(ctx);
    // 10-19 : site 1000×0,30 + 1000×0,15 = 450 ; A : k1 5e (0,05) + k2 1er (0,30) = 350 ; B : k1 3e (0,10) = 100 → 450 ÷ 900 = 50 %
    expect(view.shareOfVoice?.value).toBe(50);
    // 10-12 : site 300 (k2 non classé) ; A 2e (sous-domaine) 150 ; « xconcurrent-a.com » ne compte pas → 300 ÷ 450 = 66,7 %
    expect(view.shareOfVoice?.sparkline).toEqual([66.7, 50]);
    expect(view.shareOfVoice?.previous).toBe(66.7); // 09-21 : 300 ÷ (300 + 150)
  });

  it("Vue d'ensemble : même formule, positions des concurrents de la dernière semaine dans la table", async () => {
    const { ctx } = await setupShare(true);
    const view = await q.loadOverviewView(ctx);
    expect(view.shareOfVoice).toEqual({ available: true, competitors: 2 });
    expect(view.series.map((w) => [w.week, w.shareOfVoicePct])).toEqual([["2026-10-12", 66.7], ["2026-10-19", 50]]);
    expect(view.previousSeries.map((w) => [w.week, w.shareOfVoicePct])).toEqual([["2026-09-21", 66.7]]);
    const k1 = view.rows.find((r) => r.keywordId === "part-k1");
    expect(k1?.competitorPositions).toEqual({ "concurrent-a.com": 5, "concurrent-b.com": 3 });
    expect(view.rows.find((r) => r.keywordId === "part-k2")?.competitorPositions).toEqual({ "concurrent-a.com": 1, "concurrent-b.com": null });
  });

  it("semaines sans résultats (relevés repris de l'ancien système) : part de voix inconnue, pas 100 %", async () => {
    const { site, ctx } = await setupShare(true);
    await db.prisma.seoRankCheck.updateMany({ where: { siteId: site.id, weekStart: "2026-09-21" }, data: { results: "[]" } });
    const view = await q.loadLandscapeView(ctx);
    expect(view.shareOfVoice?.value).toBe(50);
    expect(view.shareOfVoice?.previous).toBeNull();
    expect(view.shareOfVoice?.previousSparkline).toEqual([]);
    const ranks = await q.loadCompetitorRanks(ctx, ["part-k1"], ["2026-09-21"]);
    expect(ranks).toEqual([{ keywordId: "part-k1", weekStart: "2026-09-21", ranks: { "concurrent-a.com": null, "concurrent-b.com": null }, hasResults: false }]);
  });

  it("aucun concurrent suivi : indicateur masqué et aucune lecture de `results`", async () => {
    const { ctx } = await setupShare(false);
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    const landscape = await q.loadLandscapeView(ctx);
    const overview = await q.loadOverviewView(ctx);
    expect(landscape.shareOfVoice).toBeNull();
    expect(landscape.shareOfVoiceCompetitors).toBe(0);
    expect(overview.shareOfVoice).toEqual({ available: false, competitors: 0 });
    expect(overview.series.every((w) => w.shareOfVoicePct === null)).toBe(true);
    for (const [args] of spy.mock.calls as [FindManyArgs][]) expect(args?.select?.results).toBeUndefined();
  });

  it("loadCompetitorRanks : semaines demandées seulement, mots-clés du jeu seulement, sous-domaines compris", async () => {
    const { ctx } = await setupShare(true);
    const ranks = await q.loadCompetitorRanks(ctx, ["part-k1", "part-k2", "inconnu"], ["2026-10-12", "2026-10-19"]);
    expect(ranks).toHaveLength(4);
    const find = (kw: string, w: string) => ranks.find((r) => r.keywordId === kw && r.weekStart === w)?.ranks;
    expect(find("part-k1", "2026-10-12")).toEqual({ "concurrent-a.com": 2, "concurrent-b.com": null });
    expect(find("part-k2", "2026-10-12")).toEqual({ "concurrent-a.com": null, "concurrent-b.com": null }); // « xconcurrent-a.com » ne compte pas
    expect(find("part-k1", "2026-10-19")).toEqual({ "concurrent-a.com": 5, "concurrent-b.com": 3 });
    expect(ranks.every((r) => r.hasResults)).toBe(true);
    expect(await q.loadCompetitorRanks(ctx, ["part-k1"], [])).toEqual([]);
    expect(await q.loadCompetitorRanks(ctx, [], ["2026-10-19"])).toEqual([]);
  });
});

describe("discipline de lecture", () => {
  it("`results` n'est jamais lu par le jeu de données ni par les vues sans concurrent", async () => {
    const site = await addSite("Sobre");
    await insertDemo(site.id, demoFor("s", { keywordCount: 20 }), { competitors: false });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    await q.loadLandscapeView(ctx!);
    await q.loadPagesView(ctx!);
    await q.loadCannibalizationView(ctx!);
    await q.loadSerpFeaturesView(ctx!);
    await q.loadOverviewView(ctx!); // aucun concurrent : aucune lecture de `results`
    expect(spy).toHaveBeenCalled();
    for (const [args] of spy.mock.calls as [FindManyArgs][]) {
      expect(args?.select).toBeDefined();
      expect(args?.select?.results).toBeUndefined();
    }
  });

  it("éléments SERP : `featureHolders` est lu (sans `results`) et les occupants arrivent dans la vue", async () => {
    const site = await addSite("Occupants");
    await insertDemo(site.id, demoFor("o", { keywordCount: 20 }));
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    const view = await q.loadSerpFeaturesView(ctx!);
    const calls = spy.mock.calls as [FindManyArgs][];
    expect(calls).toHaveLength(1); // une seule lecture des relevés, quel que soit le nombre de mots-clés
    expect(calls[0][0]?.select?.featureHolders).toBe(true);
    expect(calls[0][0]?.select?.results).toBeUndefined();
    expect(view.competitorDomains.length).toBeGreaterThan(0);
    // Le jeu de démonstration enregistre les occupants des dernières semaines : au moins un élément a des occupants.
    expect(view.features.some((f) => f.topHolders.length > 0)).toBe(true);
    expect(view.features.every((f) => f.topHolders.length <= 5)).toBe(true);
    expect(view.matrix.some((m) => Object.keys(m.holders).length > 0)).toBe(true);
  });

  it("éléments SERP : relevé ancien (`featureHolders` = {}) -> occupants inconnus et avertissement", async () => {
    const site = await addSite("Ancien2");
    await insertDemo(site.id, demoFor("a", { keywordCount: 10 }));
    await db.prisma.seoRankCheck.updateMany({ where: { siteId: site.id }, data: { featureHolders: "{}" } });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    const view = await q.loadSerpFeaturesView(ctx!);
    expect(view.holdersMissing).toBe(true);
    expect(view.features.every((f) => f.topHolders.length === 0)).toBe(true);
    expect(view.matrix.filter((m) => m.features.length > 0).every((m) => !m.holdersKnown)).toBe(true);
  });

  it("avec des concurrents : `results` lu en UNE requête par vue, pour les semaines des périodes affichées, appareil et lieu choisis", async () => {
    const site = await addSite("Concurrents");
    await insertDemo(site.id, demoFor("c", { keywordCount: 20 }));
    const ctx = await q.loadRankContext(site.id, new URLSearchParams("appareil=ordinateur"), NOW);
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    await q.loadOverviewView(ctx!);
    const reads = (spy.mock.calls as [FindManyArgs][]).filter(([args]) => args?.select?.results);
    expect(reads).toHaveLength(1);
    // période courante (lundis 09-28 à 10-19) et période précédente (08-31 à 09-21)
    const weeks = [...((reads[0][0]?.where?.weekStart as { in: string[] }).in)].sort();
    expect(weeks).toEqual(["2026-08-31", "2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19"]);
    expect(reads[0][0]?.where).toMatchObject({ siteId: site.id, device: "desktop", locationCode: 2384 });
    expect(reads[0][0]?.select).toEqual({ keywordId: true, weekStart: true, depthRead: true, results: true });
    spy.mockClear();
    await q.loadLandscapeView(ctx!);
    expect((spy.mock.calls as [FindManyArgs][]).filter(([args]) => args?.select?.results)).toHaveLength(1);
  });

  it("sous-domaines : « blog.concurrent-a.com » compte, « xconcurrent-a.com » non ; la meilleure position est gardée", async () => {
    const site = await addSite("Sous");
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "concurrent-a.com" } });
    await db.prisma.seoKeyword.create({ data: { id: "k1", siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "un", status: "TRACKED" } });
    await db.prisma.seoRankCheck.create({
      data: {
        siteId: site.id, keywordId: "k1", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: LAST_WEEK, position: 4, url: "https://sous.com/",
        results: JSON.stringify([[1, "xconcurrent-a.com"], [2, "blog.concurrent-a.com"], [4, "sous.com"], [5, "concurrent-a.com"]]),
      },
    });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    const map = await q.loadCompetitorPositions(ctx!, ["k1", "autre"], LAST_WEEK);
    expect(map.get("k1")).toEqual({ "concurrent-a.com": 2 });
    expect(map.has("autre")).toBe(false);
    expect((await q.loadCompetitorPositions(ctx!, ["k1"], "2026-10-12")).size).toBe(0); // autre semaine : pas de relevé
    expect((await q.loadCompetitorPositions(ctx!, ["k1"], null)).size).toBe(0);
  });

  it("le jeu de données lit un nombre fixe de tables, quel que soit le nombre de mots-clés", async () => {
    const small = await addSite("Petit");
    await insertDemo(small.id, demoFor("p", { keywordCount: 5 }), { competitors: false });
    const big = await addSite("Grand");
    await insertDemo(big.id, demoFor("g", { keywordCount: 80 }), { metrics: false, competitors: false });
    const count = async (siteId: string) => {
      const ctx = await q.loadRankContext(siteId, new URLSearchParams(), NOW);
      const spies = [vi.spyOn(db.prisma.seoKeyword, "findMany"), vi.spyOn(db.prisma.seoRankCheck, "findMany"), vi.spyOn(db.prisma.seoKeywordMetric, "findMany")];
      await q.loadRankDataset(ctx!);
      const total = spies.reduce((s, spy) => s + spy.mock.calls.length, 0);
      vi.restoreAllMocks();
      return total;
    };
    expect(await count(small.id)).toBe(3);
    expect(await count(big.id)).toBe(3);
  });
});

describe("loadSiteRankBlocks", () => {
  it("plusieurs sites : appareil et lieu par site, sites sans mot-clé ou sans relevé, nombre de requêtes fixe", async () => {
    const s1 = await addSite("Un");
    const s2 = await addSite("Deux");
    const s3 = await addSite("Trois");
    const s4 = await addSite("Quatre");
    await insertDemo(s1.id, demoFor("u", { keywordCount: 10 }), { competitors: false });
    await insertDemo(s2.id, demoFor("w", { keywordCount: 6, lastWeek: "2026-10-12" }), { metrics: false, competitors: false, devices: ["desktop"] });
    await db.prisma.seoKeyword.create({ data: { siteId: s4.id, seoSiteId: s4.id, siteDomain: "x.com", query: "seul", status: "TRACKED" } });

    const spies = [
      vi.spyOn(db.prisma.site, "findMany"),
      vi.spyOn(db.prisma.seoKeyword, "findMany"),
      vi.spyOn(db.prisma.seoRankCheck, "findMany"),
      vi.spyOn(db.prisma.seoRankCheck, "groupBy"),
      vi.spyOn(db.prisma.seoKeywordMetric, "findMany"),
    ];
    const total = () => spies.reduce((s, spy) => s + spy.mock.calls.length, 0);

    const one = await q.loadSiteRankBlocks([s1.id], NOW);
    const callsForOne = total();
    spies.forEach((spy) => spy.mockClear());
    const blocks = await q.loadSiteRankBlocks([s1.id, s2.id, s3.id, s4.id], NOW);
    expect(total()).toBe(callsForOne);
    expect(callsForOne).toBe(5);

    expect(blocks.size).toBe(4);
    expect(blocks.get(s1.id)).toEqual(one.get(s1.id));
    expect(blocks.get(s1.id)).toMatchObject({ hasData: true, trackedKeywords: 10, device: "mobile", lastWeek: LAST_WEEK, checkedKeywords: 10 });
    expect(blocks.get(s2.id)).toMatchObject({ hasData: true, trackedKeywords: 6, device: "desktop", lastWeek: "2026-10-12" });
    expect(blocks.get(s3.id)).toMatchObject({ hasData: false, trackedKeywords: 0, visibilityPct: null, sparkline: [], lastWeek: null, device: null });
    expect(blocks.get(s4.id)).toMatchObject({ hasData: false, trackedKeywords: 1, visibilityPct: null });
    expect(await q.loadSiteRankBlocks([], NOW)).toEqual(new Map());
  });
});

describe("fraîcheur et autre appareil (affichage honnête des positions)", () => {
  const MOBILE_AT = new Date("2026-10-19T10:00:00Z");
  const DESKTOP_AT = new Date("2026-10-13T10:00:00Z");

  async function setupFresh(keywordCount = 6) {
    const site = await addSite("Fraicheur");
    await insertDemo(site.id, demoFor("f", { keywordCount }), { competitors: false });
    await db.prisma.seoRankCheck.updateMany({ where: { siteId: site.id, device: "mobile" }, data: { checkedAt: MOBILE_AT } });
    await db.prisma.seoRankCheck.updateMany({ where: { siteId: site.id, device: "desktop" }, data: { checkedAt: DESKTOP_AT } });
    return site;
  }

  it("contexte : asOf, fraîcheur par appareil (lieu choisi) et pas de bandeau avec un now proche", async () => {
    const site = await setupFresh();
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    expect(ctx?.asOf).toBe(NOW.toISOString());
    expect(ctx?.freshness).toEqual({
      device: "mobile",
      latestCheckedAt: MOBILE_AT.toISOString(),
      ageDays: 2,
      stale: false,
      byDevice: {
        mobile: { latestCheckedAt: MOBILE_AT.toISOString(), ageDays: 2 },
        desktop: { latestCheckedAt: DESKTOP_AT.toISOString(), ageDays: 8 },
      },
    });
    expect(ctx?.banners).toEqual([]);
    const desktop = await q.loadRankContext(site.id, new URLSearchParams("appareil=ordinateur"), NOW);
    expect(desktop?.freshness).toMatchObject({ device: "desktop", ageDays: 8, stale: false }); // 8 jours : pas encore « ancien »
  });

  it("bandeau stale-data en tête quand la série affichée a plus de 8 jours ; seulement pour la série affichée", async () => {
    const site = await setupFresh();
    const far = new Date("2026-11-05T12:00:00Z");
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), far);
    expect(ctx?.freshness).toMatchObject({ device: "mobile", ageDays: 17, stale: true });
    expect(ctx?.freshness?.byDevice.desktop.ageDays).toBe(23);
    expect(ctx?.banners[0]).toBe("stale-data");
    // le bandeau s'ajoute aux autres, en tête
    setConfigured(false);
    const unconfigured = await q.loadRankContext(site.id, new URLSearchParams(), far);
    expect(unconfigured?.banners).toEqual(["stale-data", "not-configured"]);
    setConfigured(true);
    // un lieu sans relevé : pas de relevé pour cette série, donc pas de bandeau
    const otherPlace = await q.loadRankContext(site.id, new URLSearchParams("lieu=2250"), far);
    expect(otherPlace?.freshness).toMatchObject({ latestCheckedAt: null, ageDays: null, stale: false });
    expect(otherPlace?.banners).not.toContain("stale-data");
  });

  it("aucun relevé : pas de bandeau stale-data", async () => {
    const site = await addSite("Sans");
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "x.com", query: "a", status: "TRACKED" } });
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), new Date("2027-01-01T00:00:00Z"));
    expect(ctx?.freshness).toMatchObject({ latestCheckedAt: null, ageDays: null, stale: false });
    expect(ctx?.banners).not.toContain("stale-data");
  });

  it("jeu de données : checkedAt réel, autre appareil lu dans la même requête, sans `results`", async () => {
    const site = await setupFresh(8);
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    const ds = await q.loadRankDataset(ctx!);
    const calls = spy.mock.calls as [FindManyArgs][];
    expect(calls).toHaveLength(1); // une seule lecture des relevés pour les DEUX appareils
    expect(calls[0][0]?.select?.results).toBeUndefined();
    expect(calls[0][0]?.select?.checkedAt).toBe(true);
    expect(calls[0][0]?.select?.device).toBe(true);
    expect(ds.asOf).toBe(NOW.toISOString());
    expect(ds.points.length).toBeGreaterThan(0);
    expect(ds.points.every((p) => p.checkedAt === MOBILE_AT.toISOString())).toBe(true);
    expect(ds.otherDevice?.device).toBe("desktop");
    expect(ds.otherDevice?.points.length).toBeGreaterThan(0);
    expect(ds.otherDevice?.points.every((p) => p.checkedAt === DESKTOP_AT.toISOString())).toBe(true);
    // `weeks` et `latestWeek` ne viennent que de la série affichée
    expect(ds.weeks).toEqual([...new Set(ds.points.map((p) => p.weekStart))].sort());
    expect(ds.latestWeek).toBe(LAST_WEEK);
  });

  it("vues : âge et autre appareil exposés par les lectures de bout en bout", async () => {
    const site = await setupFresh(6);
    const ctx = await q.loadRankContext(site.id, new URLSearchParams(), NOW);
    const landscape = await q.loadLandscapeView(ctx!);
    expect(landscape).toMatchObject({ device: "mobile", asOf: NOW.toISOString() });
    expect(landscape.freshness).toMatchObject({ newestCheckedAt: MOBILE_AT.toISOString(), newestAgeDays: 2, stale: 0, checked: landscape.checkedKeywords });
    const overview = await q.loadOverviewView(ctx!);
    const row = overview.rows.find((r) => r.checked);
    expect(row).toMatchObject({ checkedAt: MOBILE_AT.toISOString(), ageDays: 2, stale: false });
    expect(row?.otherDevice).toMatchObject({ device: "desktop", checked: true });
  });

  it("exclut les lignes status = ERREUR des requêtes Positions/Bloc et expose status/confirmStatus pour SUSPECT", async () => {
    const site = await addSite("Qualite");
    await db.prisma.seoKeyword.createMany({
      data: [
        { id: "q-ok", siteId: site.id, seoSiteId: site.id, siteDomain: "qualite.com", query: "mot ok", status: "TRACKED" },
        { id: "q-err", siteId: site.id, seoSiteId: site.id, siteDomain: "qualite.com", query: "mot erreur", status: "TRACKED" },
        { id: "q-sus", siteId: site.id, seoSiteId: site.id, siteDomain: "qualite.com", query: "mot suspect", status: "TRACKED" },
      ],
    });
    await db.prisma.seoRankCheck.createMany({
      data: [
        { siteId: site.id, keywordId: "q-ok", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: LAST_WEEK, position: 2, url: "https://qualite.com/ok", status: "OK", confirmStatus: "NONE" },
        { siteId: site.id, keywordId: "q-err", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: LAST_WEEK, position: null, url: null, status: "ERREUR", statusReason: "empty_serp", confirmStatus: "PENDING" },
        { siteId: site.id, keywordId: "q-sus", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: LAST_WEEK, position: null, url: null, status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING" },
      ],
    });

    const ctx = (await q.loadRankContext(site.id, new URLSearchParams(), NOW))!;
    const ds = await q.loadRankDataset(ctx);
    expect(ds.points.map((p) => p.keywordId).sort()).toEqual(["q-ok", "q-sus"]);
    expect(ds.points.find((p) => p.keywordId === "q-sus")).toMatchObject({ status: "SUSPECT", confirmStatus: "PENDING" });

    const overview = await q.loadOverviewView(ctx);
    expect(overview.rows.find((r) => r.keywordId === "q-err")).toMatchObject({ checked: false, position: null });
    expect(overview.rows.find((r) => r.keywordId === "q-sus")).toMatchObject({ checked: true, position: null, status: "SUSPECT", confirmStatus: "PENDING" });
    expect(overview.rows.find((r) => r.keywordId === "q-ok")).toMatchObject({ checked: true, position: 2, status: "OK", confirmStatus: "NONE" });

    const block = (await q.loadSiteRankBlocks([site.id], NOW)).get(site.id)!;
    // q-err est écarté ; q-sus (SUSPECT sans rang) n'est pas mesuré : exclu et compté, jamais « hors top 100 ».
    expect(block).toMatchObject({ checkedKeywords: 1, excludedCount: 1, unrankedCount: 0, observedAveragePosition: 2 });
  });

  it("loadCannibalizationView exploite ownUrls lu en base (double classement intra-SERP sur une seule semaine)", async () => {
    const site = await addSite("IntraSerp");
    await db.prisma.seoKeyword.createMany({
      data: [
        { id: "c-multi", siteId: site.id, seoSiteId: site.id, siteDomain: "intraserp.com", query: "gestion locative", status: "TRACKED", page: "/gestion-locative" },
        { id: "c-seul", siteId: site.id, seoSiteId: site.id, siteDomain: "intraserp.com", query: "syndic", status: "TRACKED", page: "/syndic" },
      ],
    });
    await db.prisma.seoRankCheck.createMany({
      data: [
        {
          siteId: site.id,
          keywordId: "c-multi",
          device: "mobile",
          locationCode: 2384,
          languageCode: "fr",
          weekStart: LAST_WEEK,
          position: 3,
          url: "https://intraserp.com/logiciel-immobilier",
          ownUrls: JSON.stringify([
            [3, "https://intraserp.com/logiciel-immobilier"],
            [12, "https://intraserp.com/gestion-locative"],
          ]),
        },
        {
          siteId: site.id,
          keywordId: "c-seul",
          device: "mobile",
          locationCode: 2384,
          languageCode: "fr",
          weekStart: LAST_WEEK,
          position: 2,
          url: "https://intraserp.com/syndic",
          ownUrls: JSON.stringify([[2, "https://intraserp.com/syndic"]]),
        },
      ],
    });

    const ctx = (await q.loadRankContext(site.id, new URLSearchParams(), NOW))!;
    const view = await q.loadCannibalizationView(ctx);
    expect(view.rankedKeywords).toBe(2);
    expect(view.healthPct).toBe(50);
    expect(view.cannibalized).toHaveLength(1);
    expect(view.cannibalized[0]).toMatchObject({ keywordId: "c-multi", query: "gestion locative", position: 3, targetPage: "/gestion-locative" });
    expect(view.cannibalized[0]!.urls.map((u) => [u.url, u.bestPosition, u.current])).toEqual([
      ["https://intraserp.com/logiciel-immobilier", 3, true],
      ["https://intraserp.com/gestion-locative", 12, false],
    ]);
  });
});
