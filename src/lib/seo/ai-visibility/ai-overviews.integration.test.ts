import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Lecture des AI Overviews contre une VRAIE base SQLite temporaire ; `fetch` interdit. */

let dir: string;
let db: typeof import("@/lib/db");
let lib: typeof import("./ai-overviews");
const NOW = new Date("2026-12-05T10:00:00Z");

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new Error("Appel réseau interdit dans ce test.");
  }));
  dir = mkdtempSync(join(tmpdir(), "mc-aio-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  lib = await import("./ai-overviews");
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.siteCompetitor.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.com", extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const mkKw = (siteId: string, query: string, status: "TRACKED" | "PROPOSED" = "TRACKED") =>
  db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "exemple.com", query, status } });
const mkCheck = (siteId: string, keywordId: string, weekStart: string, o: { device?: string; features?: string; ownFeatures?: string; featureHolders?: string } = {}) =>
  db.prisma.seoRankCheck.create({
    data: { siteId, keywordId, device: o.device ?? "desktop", locationCode: 2384, languageCode: "fr", weekStart, features: o.features ?? '["ai_overview"]', ownFeatures: o.ownFeatures ?? "[]", featureHolders: o.featureHolders ?? "{}" },
  });

describe("getAiOverviews", () => {
  it("site inconnu : 404", async () => {
    await expect(lib.getAiOverviews("nope", NOW)).rejects.toMatchObject({ status: 404 });
  });

  it("tables vides", async () => {
    const s = await mkSite();
    const r = await lib.getAiOverviews(s.id, NOW);
    expect(r.summary).toEqual({ keywordsRead: 0, withOverview: 0, siteCited: 0, latestWeek: null });
    expect(r.keywords).toEqual([]);
    expect(r.series).toEqual([]);
  });

  it("données mixtes : suivis seulement, concurrents, JSON illisible, fenêtre de 26 semaines", async () => {
    const s = await mkSite();
    await db.prisma.siteCompetitor.create({ data: { siteId: s.id, domain: "rival.com" } });
    const a = await mkKw(s.id, "avocat abidjan");
    const b = await mkKw(s.id, "notaire");
    const c = await mkKw(s.id, "proposé", "PROPOSED");
    await mkCheck(s.id, a.id, "2026-11-30", { featureHolders: '{"ai_overview":["rival.com","x.com"]}' });
    await mkCheck(s.id, a.id, "2026-11-30", { device: "mobile", ownFeatures: '["ai_overview"]', featureHolders: '{"ai_overview":["exemple.com"]}' });
    await mkCheck(s.id, b.id, "2026-11-30", { features: "pas du json", featureHolders: "{oups" });
    await mkCheck(s.id, b.id, "2026-11-23", { ownFeatures: '["ai_overview"]' });
    await mkCheck(s.id, c.id, "2026-11-30");
    await mkCheck(s.id, a.id, "2025-01-06"); // hors fenêtre
    const r = await lib.getAiOverviews(s.id, NOW);
    expect(r.summary).toEqual({ keywordsRead: 2, withOverview: 1, siteCited: 1, latestWeek: "2026-11-30" });
    expect(r.keywords[0]).toMatchObject({ query: "avocat abidjan", devices: ["desktop", "mobile"], siteCited: true, competitors: ["rival.com"], otherDomains: ["x.com"] });
    expect(r.series).toEqual([
      { weekStart: "2026-11-23", keywords: 1, withOverview: 1, siteCited: 1 },
      { weekStart: "2026-11-30", keywords: 2, withOverview: 1, siteCited: 1 },
    ]);
    expect(r.competitorsTracked).toBe(1);
  });

  it("ancien format : site cité par ownFeatures, concurrents inconnus", async () => {
    const s = await mkSite();
    const a = await mkKw(s.id, "k");
    await mkCheck(s.id, a.id, "2026-11-30", { ownFeatures: '["ai_overview"]' });
    const r = await lib.getAiOverviews(s.id, NOW);
    expect(r.keywords[0]).toMatchObject({ siteCited: true, competitorsKnown: false });
  });

  it("isolation entre sites ; site archivé lisible", async () => {
    const s1 = await mkSite("exemple.com", { archivedAt: new Date() });
    const s2 = await mkSite("autre.com");
    const k1 = await mkKw(s1.id, "un");
    const k2 = await mkKw(s2.id, "deux");
    await mkCheck(s1.id, k1.id, "2026-11-30");
    await mkCheck(s2.id, k2.id, "2026-11-30");
    const r = await lib.getAiOverviews(s1.id, NOW);
    expect(r.keywords.map((k) => k.query)).toEqual(["un"]);
    expect(r.site.domain).toBe("exemple.com");
  });
});
