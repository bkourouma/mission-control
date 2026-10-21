import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { envelope, makeClient, mockTransport, okTask } from "@/lib/dataforseo/test-helpers";

/** Métriques de mots-clés contre une VRAIE base SQLite temporaire (migrations réelles), transport DataForSEO simulé. */

let dir: string;
let db: typeof import("@/lib/db");
let metrics: typeof import("@/lib/seo/keyword-metrics");

const NOW = new Date("2026-10-21T10:00:00Z");
const DAY = 86_400_000;
const CI = 2384; // locationCodeForCountry("ci") : vérifié plus bas

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-metrics-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  metrics = await import("@/lib/seo/keyword-metrics");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const { prisma } = db;
  await prisma.seoKeywordMetric.deleteMany();
  await prisma.seoKeyword.deleteMany();
  await prisma.dataForSeoSpend.deleteMany();
  await prisma.site.deleteMany();
});

async function addSite(id: string, extra: Record<string, unknown> = {}) {
  return db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr", ...extra } });
}

async function addKeywords(siteId: string, queries: string[], extra: Record<string, unknown> = {}) {
  await db.prisma.seoKeyword.createMany({
    data: queries.map((query) => ({ siteId, seoSiteId: siteId, siteDomain: `${siteId}.com`, query, status: "TRACKED" as const, ...extra })),
  });
}

/** Faux Labs : une réponse par requête ; les mots-clés commençant par « vide » n'ont aucune donnée. */
function labsTransport() {
  return mockTransport((req) => {
    const body = (req.body as Array<{ keywords: string[] }>)[0]!;
    const items = body.keywords
      .filter((k) => !k.startsWith("vide"))
      .map((keyword) => ({
        keyword,
        keyword_info: {
          search_volume: 1000,
          cpc: 0.5,
          competition: 0.25,
          monthly_searches: [
            { year: 2026, month: 8, search_volume: 10 },
            { year: 2026, month: 9, search_volume: 20 },
          ],
        },
        keyword_properties: { keyword_difficulty: 42 },
        search_intent_info: { main_intent: "commercial" },
      }));
    return envelope([okTask([{ items }], { cost: 0.096 })]);
  });
}

const calledKeywords = (t: ReturnType<typeof labsTransport>) => t.calls.map((c) => (c.body as Array<{ keywords: string[] }>)[0]!.keywords);

describe("refreshKeywordMetrics", () => {
  it("1 500 mots-clés : 3 appels (700, 700, 100), chacun enregistré ; un second appel le même jour ne demande rien", async () => {
    await addSite("s1");
    await addKeywords("s1", Array.from({ length: 1500 }, (_, i) => `mot ${i}`));
    const t = labsTransport();
    const { client } = makeClient(t);

    const r = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r).toEqual({ state: "ok", due: 1500, requested: 1500, updated: 1500, batches: 3, capReached: false });
    expect(calledKeywords(t).map((k) => k.length)).toEqual([700, 700, 100]);
    expect(t.calls[0]!.body).toMatchObject([{ location_code: CI, language_code: "fr" }]);
    expect(await db.prisma.seoKeywordMetric.count()).toBe(1500);

    const row = await db.prisma.seoKeywordMetric.findFirstOrThrow({ where: { query: "mot 3" } });
    expect(row).toMatchObject({ locationCode: CI, languageCode: "fr", volume: 1000, difficulty: 42, intent: "commercial", cpc: 0.5, competition: 0.25 });
    expect(JSON.parse(row.trend)).toEqual([10, 20]);
    expect(row.collectedAt).toEqual(NOW);

    const again = await metrics.refreshKeywordMetrics({ client, now: new Date(NOW.getTime() + 5 * DAY) });
    expect(again).toMatchObject({ due: 0, requested: 0, batches: 0 });
    expect(t.calls).toHaveLength(3);
  }, 60_000);

  it("nouveau mois (plus de 30 jours) : rafraîchissement ; les plus anciennes sont demandées d'abord", async () => {
    await addSite("s1");
    await addKeywords("s1", ["ancien", "recent"]);
    const t = labsTransport();
    const { client } = makeClient(t);
    await db.prisma.seoKeywordMetric.createMany({
      data: [
        { query: "ancien", locationCode: CI, languageCode: "fr", collectedAt: new Date(NOW.getTime() - 60 * DAY) },
        { query: "recent", locationCode: CI, languageCode: "fr", collectedAt: new Date(NOW.getTime() - 20 * DAY) },
      ],
    });
    const r1 = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r1).toMatchObject({ due: 1, requested: 1 });
    expect(calledKeywords(t)).toEqual([["ancien"]]);

    const later = new Date(NOW.getTime() + 31 * DAY);
    const r2 = await metrics.refreshKeywordMetrics({ client, now: later });
    expect(r2).toMatchObject({ due: 2, requested: 2, batches: 1 });
    expect(calledKeywords(t)[1]).toEqual(["recent", "ancien"]); // « recent » est le plus ancien des deux (collecté il y a 20 j contre 0 j)
  });

  it("plafond au 2e lot : le 1er lot est conservé, capReached, pas d'exception", async () => {
    await addSite("s1");
    await addKeywords("s1", Array.from({ length: 1500 }, (_, i) => `mot ${i}`));
    const t = labsTransport();
    const { client } = makeClient(t, { monthlyCapUsd: 0.15 });
    const r = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r).toMatchObject({ state: "ok", due: 1500, requested: 700, updated: 700, batches: 1, capReached: true });
    expect(t.calls).toHaveLength(1);
    expect(await db.prisma.seoKeywordMetric.count()).toBe(700);
  });

  it("plafond déjà atteint en base : paused, aucun appel", async () => {
    await addSite("s1");
    await addKeywords("s1", ["a"]);
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp", costUsd: 50, createdAt: NOW } });
    const t = labsTransport();
    const { client } = makeClient(t);
    const r = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r).toMatchObject({ state: "paused", due: 1, batches: 0 });
    expect(t.calls).toHaveLength(0);
  });

  it("sans client : not_configured, aucun appel, rien d'écrit", async () => {
    await addSite("s1");
    await addKeywords("s1", ["a", "b"]);
    const r = await metrics.refreshKeywordMetrics({ client: null, now: NOW });
    expect(r).toEqual({ state: "not_configured", due: 2, requested: 0, updated: 0, batches: 0, capReached: false });
    expect(await db.prisma.seoKeywordMetric.count()).toBe(0);
  });

  it("erreur DataForSEO : arrêt avec message français, progrès conservés", async () => {
    await addSite("s1");
    await addKeywords("s1", Array.from({ length: 800 }, (_, i) => `mot ${i}`));
    const ok = labsTransport();
    const t = mockTransport((req, index) => (index === 0 ? ok(req) : { status: 503, json: { status_code: 50000 } }));
    const { client } = makeClient(t);
    const r = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r.batches).toBe(1);
    expect(r.updated).toBe(700);
    expect(r.capReached).toBe(false);
    expect(r.error).toMatch(/DataForSEO/);
    expect(await db.prisma.seoKeywordMetric.count()).toBe(700);
  });

  it("mot-clé sans donnée chez DataForSEO : enregistré en nul, pas redemandé avant 30 jours", async () => {
    await addSite("s1");
    await addKeywords("s1", ["vide un", "plein"]);
    const t = labsTransport();
    const { client } = makeClient(t);
    await metrics.refreshKeywordMetrics({ client, now: NOW });
    const empty = await db.prisma.seoKeywordMetric.findFirstOrThrow({ where: { query: "vide un" } });
    expect(empty).toMatchObject({ volume: null, difficulty: null, intent: null, cpc: null, competition: null, trend: "[]" });
    expect(empty.collectedAt).toEqual(NOW);
    const again = await metrics.refreshKeywordMetrics({ client, now: new Date(NOW.getTime() + 10 * DAY) });
    expect(again.due).toBe(0);
  });

  it("lieu et langue propres au mot-clé ; lots groupés par lieu", async () => {
    await addSite("s1");
    await addKeywords("s1", ["site"]);
    await addKeywords("s1", ["propre"], { locationCode: 2250, languageCode: "FR" });
    await addKeywords("s1", ["anglais"], { locationCode: 2840, languageCode: "en" });
    const t = labsTransport();
    const { client } = makeClient(t);
    const r = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r.batches).toBe(3);
    const places = t.calls.map((c) => {
      const b = (c.body as Array<{ keywords: string[]; location_code: number; language_code: string }>)[0]!;
      return `${b.keywords.join(",")}@${b.location_code}/${b.language_code}`;
    });
    expect(places.sort()).toEqual([`anglais@2840/en`, `propre@2250/fr`, `site@${CI}/fr`].sort());
    expect(await db.prisma.seoKeywordMetric.findFirst({ where: { query: "propre", locationCode: 2250, languageCode: "fr" } })).not.toBeNull();
  });

  it("mot-clé sans lieu connu, site archivé et mot-clé non suivi : ignorés", async () => {
    await addSite("inconnu", { country: "zz" });
    await addSite("archive", { archivedAt: NOW });
    await addSite("ok");
    await addKeywords("inconnu", ["sans lieu"]);
    await addKeywords("archive", ["archivé"]);
    await addKeywords("ok", ["écarté"], { status: "REJECTED" });
    await addKeywords("ok", ["suivi"]);
    const t = labsTransport();
    const { client } = makeClient(t);
    const r = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r).toMatchObject({ due: 1, requested: 1 });
    expect(calledKeywords(t)).toEqual([["suivi"]]);
  });

  it("requête partagée par deux sites : demandée une seule fois", async () => {
    await addSite("s1");
    await addSite("s2");
    await addKeywords("s1", ["commun", "propre 1"]);
    await addKeywords("s2", ["commun", "propre 2"]);
    const t = labsTransport();
    const { client } = makeClient(t);
    const r = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(r).toMatchObject({ due: 3, requested: 3, batches: 1 });
    expect(calledKeywords(t)[0]!.filter((k) => k === "commun")).toHaveLength(1);
    expect(await db.prisma.seoKeywordMetric.count()).toBe(3);
  });

  it("maxBatches limite le nombre d'appels", async () => {
    await addSite("s1");
    await addKeywords("s1", Array.from({ length: 1500 }, (_, i) => `mot ${i}`));
    const t = labsTransport();
    const { client } = makeClient(t);
    const r = await metrics.refreshKeywordMetrics({ client, now: NOW, maxBatches: 2 });
    expect(r).toMatchObject({ batches: 2, updated: 1400, capReached: false });
    const next = await metrics.refreshKeywordMetrics({ client, now: NOW });
    expect(next).toMatchObject({ due: 100, batches: 1 });
  });
});
