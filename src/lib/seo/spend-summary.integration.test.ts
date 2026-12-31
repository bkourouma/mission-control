import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Résumé du compteur de dépense contre une vraie base SQLite temporaire. Aucun appel réseau, identifiants simulés par l'argument `env`. */

let dir: string;
let db: typeof import("@/lib/db");
let ss: typeof import("./spend-summary");

const NOW = new Date("2026-10-21T10:00:00Z");
const ENV_OK = { DATAFORSEO_LOGIN: "login-test", DATAFORSEO_PASSWORD: "mdp-test" };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-spendsummary-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ss = await import("./spend-summary");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
});

const spend = (month: string, service: string, costUsd: number, taskId: string | null = null) =>
  db.prisma.dataForSeoSpend.create({ data: { month, createdAt: new Date(`${month}-15T10:00:00Z`), service, costUsd, taskId } });

async function seedSite(id: string, keywords: number, extra: Record<string, unknown> = {}) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr", ...extra } });
  for (let i = 0; i < keywords; i++) {
    await db.prisma.seoKeyword.create({ data: { siteId: id, seoSiteId: id, siteDomain: `${id}.com`, query: `mot ${id} ${i}`, status: "TRACKED" } });
  }
}

describe("loadSpendSummary", () => {
  it("compte seulement le mois en cours, pas le mois précédent", async () => {
    await spend("2026-09", "serp_task_post", 30);
    await spend("2026-10", "serp_task_post", 10);
    await spend("2026-10", "labs_keyword_overview", 2.5);
    const s = await ss.loadSpendSummary({ env: ENV_OK, now: NOW });
    expect(s).toMatchObject({ month: "2026-10", spentUsd: 12.5, capUsd: 50, remainingUsd: 37.5, percentUsed: 25, alertLevel: "ok", configured: true });
    expect(s.breakdown).toBeNull();
  });

  it("marqueurs serp_pending : exclus de la ventilation, sans effet sur la somme", async () => {
    await spend("2026-10", "serp_task_post", 4, "t1");
    await spend("2026-10", "serp_pending", 0, "tag-1");
    await spend("2026-10", "serp_pending", 0, "tag-2");
    const s = await ss.loadSpendSummary({ env: ENV_OK, now: NOW, includeBreakdown: true });
    expect(s.spentUsd).toBe(4);
    expect(s.breakdown).toEqual([{ service: "serp_task_post", label: "Relevés de positions (SERP)", costUsd: 4, count: 1 }]);
  });

  it("plafond atteint : alerte, reste nul, collecte en pause quand des relevés manquent", async () => {
    await seedSite("siteA", 3);
    await spend("2026-10", "serp_task_post", 50);
    const s = await ss.loadSpendSummary({ env: ENV_OK, now: NOW, siteId: "siteA" });
    expect(s).toMatchObject({ spentUsd: 50, remainingUsd: 0, percentUsed: 100, alertLevel: "cap_reached" });
    expect(s.collection.state).toBe("paused");
    expect(s.collection.expected).toBe(6);
  });

  it("à 80 % : avertissement", async () => {
    await spend("2026-10", "serp_task_post", 40);
    expect((await ss.loadSpendSummary({ env: ENV_OK, now: NOW })).alertLevel).toBe("warning");
  });

  it("non configuré : état dédié, aucune valeur d'identifiant dans le résumé", async () => {
    const s = await ss.loadSpendSummary({ env: {}, now: NOW });
    expect(s.configured).toBe(false);
    expect(s.collection.state).toBe("not_configured");
    const env = { DATAFORSEO_LOGIN: "login-secret-xyz", DATAFORSEO_PASSWORD: "mdp-secret-xyz" };
    expect(JSON.stringify(await ss.loadSpendSummary({ env, now: NOW }))).not.toMatch(/secret-xyz/);
  });

  it("coût prévisionnel : tous les sites actifs, part du site demandé, archivés exclus, 2 appareils", async () => {
    await seedSite("siteA", 100);
    await seedSite("siteB", 50);
    await seedSite("siteArch", 400, { archivedAt: new Date("2026-09-01T00:00:00Z") });
    const s = await ss.loadSpendSummary({ env: ENV_OK, now: NOW, siteId: "siteA" });
    expect(s.forecast).toMatchObject({ trackedKeywords: 150, siteTrackedKeywords: 100, devices: 2, withinCap: true });
    // 150 mots-clés x 2 appareils x 4,33 x 0,0066 $ + métriques
    expect(s.forecast.totalUsd).toBeGreaterThan(8.5);
    expect(s.forecast.totalUsd).toBeLessThan(8.8);
    expect(s.forecast.siteUsd).toBeGreaterThan(5.7);
    expect(s.forecast.siteUsd).toBeLessThan(s.forecast.totalUsd);
    const all = await ss.loadSpendSummary({ env: ENV_OK, now: NOW });
    expect(all.forecast.siteUsd).toBeNull();
  });

  it("aucun mot-clé : état dédié", async () => {
    await seedSite("siteA", 0);
    const s = await ss.loadSpendSummary({ env: ENV_OK, now: NOW, siteId: "siteA" });
    expect(s.collection.state).toBe("no_keywords");
    expect(s.collection.lastCheckedAt).toBeNull();
  });
});
