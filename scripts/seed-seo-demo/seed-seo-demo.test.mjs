import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Jeu de démonstration SEO contre une vraie base SQLite temporaire (migrate deploy, puis le script) :
 * création, second passage sans doublon, chaque table du contrat « seo-rivaliser » remplie pour le site riche,
 * retrait qui ramène TOUTES les tables à leur état initial sans toucher aux données réelles, refus en production.
 */

const toUrl = (file) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-05T10:00:00.000Z");
const RICH = "cseodemoimmobilier000001";

/** Les 11 tables créées par le contrat (docs/seo/CONTRAT-DONNEES-2026-12-05.md). */
const CONTRACT_TABLES = [
  "SeoChartAnnotation",
  "SeoPaaQuestion",
  "SeoCtrCurve",
  "SeoCompetitorSnapshot",
  "SeoCompetitorPage",
  "SeoDisavow",
  "SeoAiVisibilitySchedule",
  "SeoBotVisitDay",
  "SeoAiReferralDay",
  "SeoIndexNowSubmission",
  "SeoWebVitalDay",
];

/** Colonnes ajoutées par le contrat : au moins une ligne du site riche les renseigne. */
const CONTRACT_COLUMNS = [
  ["Site", "brandTerms", `"id" = ?`],
  ["Site", "indexNowKey", `"id" = ?`],
  ["Site", "webVitalsKey", `"id" = ?`],
  ["SiteAudit", "optimizationScore", `"siteId" = ?`],
  ["AuditPage", "simhash", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["AuditPage", "securityHeaders", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["AuditPage", "imagesLegacyFormat", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["AuditPage", "imagesWithoutSize", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["SiteCompetitor", "sitemapUrl", `"siteId" = ?`],
  ["SiteCompetitor", "sitemapStatus", `"siteId" = ?`],
  ["SeoWritingDocument", "authorName", `"siteId" = ?`],
  ["SeoWritingDocument", "authorBio", `"siteId" = ?`],
  ["SeoWritingDocument", "sources", `"siteId" = ?`],
  ["SeoWritingDocument", "slug", `"siteId" = ?`],
  ["SeoWritingDocument", "structuredData", `"siteId" = ?`],
  ["SeoWritingDocument", "seoTitle", `"siteId" = ?`],
  ["SeoWritingDocument", "metaDescription", `"siteId" = ?`],
  ["SeoWritingProfile", "authorName", `"siteId" = ?`],
  ["SeoAiPrompt", "persona", `"siteId" = ?`],
  ["SeoAiVisibilityResult", "sentiment", `"runId" IN (SELECT "id" FROM "SeoAiVisibilityRun" WHERE "siteId" = ?)`],
  ["SeoAiVisibilityResult", "brandRank", `"runId" IN (SELECT "id" FROM "SeoAiVisibilityRun" WHERE "siteId" = ?)`],
  ["SeoSiteAlertSettings", "emailTo", `"siteId" = ?`],
  ["SeoIdea", "opportunityScore", `"siteId" = ?`],
];

let dir;
let url;
let db;
let seed;

async function countAll() {
  const tables = await db.prisma.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY name`,
  );
  const out = {};
  for (const { name } of tables) {
    const [row] = await db.prisma.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "${name}"`);
    out[name] = Number(row.n);
  }
  return out;
}

async function countWhere(table, where, ...params) {
  const [row] = await db.prisma.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "${table}" WHERE ${where}`, ...params);
  return Number(row.n);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-seo-demo-"));
  url = toUrl(join(dir, "demo.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  seed = await import("./seed");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("jeu de démonstration SEO", () => {
  it("crée, recrée sans doublon, remplit le contrat, puis se retire sans toucher aux données réelles", async () => {
    // Données « réelles » préexistantes : un site, un mot-clé, une métrique en cache sur une requête du catalogue.
    const real = await db.prisma.site.create({ data: { name: "Site réel", domain: "reel.example", scopeValue: "reel.example" } });
    await db.prisma.seoKeyword.create({ data: { siteId: real.id, seoSiteId: real.id, siteDomain: "reel.example", query: "prix loyer abidjan", status: "TRACKED" } });
    await db.prisma.seoKeywordMetric.create({
      data: { query: "prix loyer abidjan", locationCode: 2384, languageCode: "fr", volume: 1234, collectedAt: new Date("2026-11-01T08:00:00.000Z") },
    });
    const initial = await countAll();

    const first = await seed.seedSeoDemo({ now: NOW });
    expect(first.richSiteId).toBe(RICH);
    const afterFirst = await countAll();

    // Chaque table du contrat a au moins une ligne pour le site riche.
    for (const table of CONTRACT_TABLES) {
      expect(await countWhere(table, `"siteId" = ?`, RICH), table).toBeGreaterThan(0);
    }
    for (const [table, column, where] of CONTRACT_COLUMNS) {
      expect(await countWhere(table, `${where} AND "${column}" IS NOT NULL`, RICH), `${table}.${column}`).toBeGreaterThan(0);
    }
    // Volumes attendus des familles principales.
    expect(await countWhere("SiteAudit", `"siteId" = ? AND "status" = 'SUCCESS'`, RICH)).toBe(2);
    expect(await countWhere("AuditPage", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`, RICH)).toBeGreaterThan(150);
    expect(await countWhere("SeoKeyword", `"seoSiteId" = ?`, RICH)).toBe(25);
    expect(await countWhere("SeoRankCheck", `"siteId" = ?`, RICH)).toBe(25 * 12 * 2);
    expect(await countWhere("GscDay", `"siteId" = ? AND "device" = 'ALL'`, RICH)).toBeGreaterThan(450);
    expect(await countWhere("SeoAiPrompt", `"siteId" = ? AND "persona" IS NOT NULL`, RICH)).toBe(2);
    expect(await countWhere("SeoAiVisibilityRun", `"siteId" = ? AND "state" = 'DONE'`, RICH)).toBe(3);
    expect(await countWhere("SeoCompetitorSnapshot", `"siteId" = ?`, RICH)).toBe(18);
    expect(await countWhere("SeoDisavow", `"siteId" = ?`, RICH)).toBe(2);
    expect(await countWhere("SeoIndexNowSubmission", `"siteId" = ?`, RICH)).toBe(3);
    expect(await countWhere("SeoWritingDocument", `"siteId" = ?`, RICH)).toBe(3);
    expect(await countWhere("SeoOutcome", `"siteId" = ? AND "horizonDays" IN (7, 28) AND "measuredAt" IS NOT NULL`, RICH)).toBe(3);
    // Prudence : aucune alerte en attente d'envoi, réglages d'alertes coupés, pas de planification automatique sans plafond.
    expect(await countWhere("SeoAlert", `"siteId" = ? AND "notifiedAt" IS NULL`, RICH)).toBe(0);
    expect(await countWhere("SeoSiteAlertSettings", `"enabled" = 1 AND "siteId" IN (?, 'cseodemovide000000000001')`, RICH)).toBe(0);
    expect(await countWhere("SiteAuditSettings", `"frequency" <> 'MANUAL' AND "siteId" IN (?, 'cseodemovide000000000001')`, RICH)).toBe(0);
    // La métrique réelle n'a pas été écrasée.
    const metric = await db.prisma.seoKeywordMetric.findFirst({ where: { query: "prix loyer abidjan", locationCode: 2384, languageCode: "fr" } });
    expect(metric?.volume).toBe(1234);

    // Second passage : mêmes compteurs dans toutes les tables (aucun doublon).
    await seed.seedSeoDemo({ now: NOW });
    expect(await countAll()).toEqual(afterFirst);

    // Retrait : toutes les tables reviennent à l'état initial ; les données réelles restent.
    const cleared = await seed.clearSeoDemo();
    expect(cleared.sites).toBe(2);
    expect(cleared.folder).toBe(true);
    expect(await countAll()).toEqual(initial);
    expect(await db.prisma.site.count({ where: { id: real.id } })).toBe(1);
    expect((await db.prisma.seoKeywordMetric.findFirst({ where: { query: "prix loyer abidjan", locationCode: 2384 } }))?.volume).toBe(1234);

    // Un second retrait ne fait rien.
    expect(await seed.clearSeoDemo()).toEqual({ sites: 0, folder: false, keywords: 0, metrics: 0 });
  }, 600_000);

  it("refuse de s'exécuter avec NODE_ENV=production, sans rien écrire", async () => {
    const before = await countAll();
    const run = spawnSync(process.execPath, [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), join(process.cwd(), "scripts/seed-seo-demo.ts")], {
      env: { ...process.env, NODE_ENV: "production", DATABASE_URL: url },
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("NODE_ENV=production");
    expect(await countAll()).toEqual(before);
  }, 90_000);
});
