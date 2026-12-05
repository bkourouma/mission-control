import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";

/** computeAuditTotals et writeAuditTotals contre une VRAIE base SQLite temporaire (migrations réelles). */

let t: TestDb;
let sc: typeof import("./score");
let siteId: string;

beforeAll(async () => {
  t = await openTestDb("mc-score-");
  sc = await import("./score");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
});

type Sev = "ERROR" | "WARNING" | "NOTICE";

async function issue(auditId: string, checkId: string, severity: Sev, pageId: number | null) {
  await t.db.prisma.auditIssue.create({ data: { auditId, checkId, severity, pageId } });
}

async function setup(count: number, over: Record<string, unknown>[] = []) {
  const a = await seedAudit(t, siteId);
  const ids = await seedPages(t, a.id, Array.from({ length: count }, (_, i) => (over[i] ?? {}) as never));
  return { a, ids: [...ids.entries()].sort((x, y) => x[1] - y[1]).map((e) => e[1]) };
}

describe("computeAuditTotals", () => {
  it("0 page : score nul, compteurs à 0", async () => {
    const a = await seedAudit(t, siteId);
    expect(await sc.computeAuditTotals(a.id)).toEqual({ pagesCounted: 0, pagesWithError: 0, errorCount: 0, warningCount: 0, noticeCount: 0, healthScore: null, optimizationScore: null });
  });

  it("toutes les pages saines : 100", async () => {
    const { a } = await setup(5);
    const r = await sc.computeAuditTotals(a.id);
    expect(r).toMatchObject({ pagesCounted: 5, pagesWithError: 0, healthScore: 100, optimizationScore: 100 });
  });

  it("une page en erreur sur 10 000 : 99,9 et jamais 100", async () => {
    const a = await seedAudit(t, siteId);
    const n = 10_000;
    for (let i = 0; i < n; i += 500) {
      await t.db.prisma.auditPage.createMany({ data: Array.from({ length: Math.min(500, n - i) }, (_, k) => ({ auditId: a.id, url: `https://exemple.com/p${i + k}` })) });
    }
    const first = await t.db.prisma.auditPage.findFirstOrThrow({ where: { auditId: a.id }, select: { id: true } });
    await issue(a.id, "title-missing", "ERROR", first.id);
    const r = await sc.computeAuditTotals(a.id);
    expect(r.pagesCounted).toBe(n);
    expect(r.pagesWithError).toBe(1);
    expect(r.healthScore).toBe(99.9);
    expect(r.optimizationScore).toBe(99.9);
  }, 60_000);

  it("toutes les pages en erreur : 0", async () => {
    const { a, ids } = await setup(3);
    for (const id of ids) await issue(a.id, "title-missing", "ERROR", id);
    expect((await sc.computeAuditTotals(a.id)).healthScore).toBe(0);
  });

  it("1 page en erreur sur 3 : 66,7 de santé (2 saines sur 3)", async () => {
    const { a, ids } = await setup(3);
    await issue(a.id, "title-missing", "ERROR", ids[0]);
    expect((await sc.computeAuditTotals(a.id)).healthScore).toBe(66.7);
  });

  it("2 pages en erreur sur 3 : 33,3", async () => {
    const { a, ids } = await setup(3);
    await issue(a.id, "title-missing", "ERROR", ids[0]);
    await issue(a.id, "title-missing", "ERROR", ids[1]);
    expect((await sc.computeAuditTotals(a.id)).healthScore).toBe(33.3);
  });

  it("problèmes de site : hors score, mais présents dans les compteurs", async () => {
    const { a } = await setup(2);
    await issue(a.id, "robots-missing", "ERROR", null);
    await issue(a.id, "sitemap-missing", "WARNING", null);
    await issue(a.id, "site-note", "NOTICE", null);
    const r = await sc.computeAuditTotals(a.id);
    expect(r).toMatchObject({ pagesWithError: 0, healthScore: 100, errorCount: 1, warningCount: 1, noticeCount: 1 });
  });

  it("page bloquée par robots.txt : absente du dénominateur ET du numérateur", async () => {
    const { a, ids } = await setup(3, [{}, {}, { blockedByRobots: true, statusCode: null }]);
    await issue(a.id, "title-missing", "ERROR", ids[0]);
    await issue(a.id, "title-missing", "ERROR", ids[2]); // page bloquée : ne compte pas dans pagesWithError
    const r = await sc.computeAuditTotals(a.id);
    expect(r.pagesCounted).toBe(2);
    expect(r.pagesWithError).toBe(1);
    expect(r.healthScore).toBe(50);
  });

  it("une page avec trois erreurs : une fois dans pagesWithError, trois fois dans errorCount", async () => {
    const { a, ids } = await setup(4);
    await issue(a.id, "title-missing", "ERROR", ids[0]);
    await issue(a.id, "h1-missing", "ERROR", ids[0]);
    await issue(a.id, "meta-description-missing", "ERROR", ids[0]);
    const r = await sc.computeAuditTotals(a.id);
    expect(r.pagesWithError).toBe(1);
    expect(r.errorCount).toBe(3);
    expect(r.healthScore).toBe(75);
  });

  it("exclut les contrôles informatifs de tous les compteurs et du score", async () => {
    const { a, ids } = await setup(2);
    await issue(a.id, "response-fast", "ERROR", ids[0]);
    await issue(a.id, "response-correct", "NOTICE", ids[1]);
    await issue(a.id, "schema-types-detected", "WARNING", null);
    const r = await sc.computeAuditTotals(a.id);
    expect(r).toMatchObject({ pagesWithError: 0, errorCount: 0, warningCount: 0, noticeCount: 0, healthScore: 100 });
  });

  it("compte les contrôles personnalisés", async () => {
    const { a, ids } = await setup(2);
    await issue(a.id, "custom:abc123", "ERROR", ids[0]);
    await issue(a.id, "custom:abc123", "WARNING", ids[1]);
    const r = await sc.computeAuditTotals(a.id);
    expect(r).toMatchObject({ pagesWithError: 1, errorCount: 1, warningCount: 1, healthScore: 50 });
  });

  it("n'agrège pas les autres audits", async () => {
    const { a, ids } = await setup(2);
    const other = await setup(2);
    await issue(other.a.id, "title-missing", "ERROR", other.ids[0]);
    await issue(a.id, "h1-missing", "WARNING", ids[0]);
    const r = await sc.computeAuditTotals(a.id);
    expect(r).toMatchObject({ errorCount: 0, warningCount: 1, healthScore: 100 });
  });

  it("audit inconnu : Error en français", async () => {
    await expect(sc.computeAuditTotals("inconnu")).rejects.toThrow(/Audit introuvable/);
  });
});

describe("totalsFromDrafts", () => {
  type D = { checkId: string; pageId: number | null; severity: Sev };

  it("pur : occurrences par niveau, informatifs exclus, site hors score, pages bloquées hors numérateur", () => {
    const drafts: D[] = [
      { checkId: "title-missing", pageId: 1, severity: "ERROR" },
      { checkId: "h1-missing", pageId: 1, severity: "ERROR" },
      { checkId: "title-missing", pageId: 3, severity: "ERROR" },
      { checkId: "robots-missing", pageId: null, severity: "ERROR" },
      { checkId: "response-fast", pageId: 2, severity: "ERROR" },
      { checkId: "custom:x", pageId: 2, severity: "WARNING" },
      { checkId: "site-note", pageId: null, severity: "NOTICE" },
    ];
    expect(sc.totalsFromDrafts(drafts, 2, new Set([3]))).toEqual({ pagesCounted: 2, pagesWithError: 1, errorCount: 4, warningCount: 1, noticeCount: 1, healthScore: 50, optimizationScore: 11.4 });
    expect(sc.totalsFromDrafts([], 0)).toEqual({ pagesCounted: 0, pagesWithError: 0, errorCount: 0, warningCount: 0, noticeCount: 0, healthScore: null, optimizationScore: null });
  });

  it("donne les mêmes totaux que computeAuditTotals après écriture, sur un jeu mélangé", async () => {
    const { a, ids } = await setup(6, [{}, {}, {}, {}, { blockedByRobots: true, statusCode: null }, { blockedByRobots: true, statusCode: null }]);
    const drafts: D[] = [
      { checkId: "title-missing", pageId: ids[0], severity: "ERROR" },
      { checkId: "h1-missing", pageId: ids[0], severity: "ERROR" },
      { checkId: "meta-description-missing", pageId: ids[1], severity: "WARNING" },
      { checkId: "title-duplicate", pageId: ids[2], severity: "NOTICE" },
      { checkId: "title-missing", pageId: ids[4], severity: "ERROR" }, // page bloquée
      { checkId: "robots-blocks-important-page", pageId: ids[5], severity: "ERROR" }, // page bloquée
      { checkId: "robots-missing", pageId: null, severity: "ERROR" },
      { checkId: "sitemap-missing", pageId: null, severity: "WARNING" },
      { checkId: "response-fast", pageId: ids[3], severity: "ERROR" }, // informatif
      { checkId: "schema-types-detected", pageId: null, severity: "NOTICE" }, // informatif
      { checkId: "custom:abc", pageId: ids[3], severity: "ERROR" },
      { checkId: "custom:abc", pageId: ids[1], severity: "ERROR" },
    ];
    await t.db.prisma.auditIssue.createMany({ data: drafts.map((d) => ({ auditId: a.id, ...d })) });
    const pagesCounted = await t.db.prisma.auditPage.count({ where: { auditId: a.id, blockedByRobots: false } });
    const blocked = new Set([ids[4], ids[5]]);
    const fromDb = await sc.computeAuditTotals(a.id);
    expect(sc.totalsFromDrafts(drafts, pagesCounted, blocked)).toEqual(fromDb);
    expect(fromDb.pagesWithError).toBe(3);
    expect(fromDb.errorCount).toBe(7);
    expect(fromDb.optimizationScore).toBe(sc.totalsFromDrafts(drafts, pagesCounted, blocked).optimizationScore);
  });
});

describe("writeAuditTotals : statut conditionnel", () => {
  const totals = { pagesCounted: 3, pagesWithError: 1, errorCount: 4, warningCount: 5, noticeCount: 6, healthScore: 66.7, optimizationScore: 14.5 };

  it.each(["CANCELED", "FAILED", "SUCCESS"] as const)("n'écrase jamais un audit %s", async (status) => {
    const fin = new Date("2026-09-01T00:00:00Z");
    const a = await seedAudit(t, siteId, { status, finishedAt: fin });
    await sc.writeAuditTotals(a.id, totals, { status: "SUCCESS", finishedAt: new Date() });
    const r = await t.db.prisma.siteAudit.findUniqueOrThrow({ where: { id: a.id } });
    expect(r.status).toBe(status);
    expect(r.finishedAt?.getTime()).toBe(fin.getTime());
    expect([r.errorCount, r.healthScore, r.optimizationScore]).toEqual([0, null, null]);
  });
});

describe("writeAuditTotals", () => {
  const totals = { pagesCounted: 3, pagesWithError: 1, errorCount: 4, warningCount: 5, noticeCount: 6, healthScore: 66.7, optimizationScore: 14.5 };

  it("sans extra : compteurs et score seulement, statut et dates inchangés", async () => {
    const a = await seedAudit(t, siteId, { pagesCrawled: 11, pagesDiscovered: 22 });
    await sc.writeAuditTotals(a.id, totals);
    const r = await t.db.prisma.siteAudit.findUniqueOrThrow({ where: { id: a.id } });
    expect([r.errorCount, r.warningCount, r.noticeCount, r.healthScore, r.optimizationScore]).toEqual([4, 5, 6, 66.7, 14.5]);
    expect(r.status).toBe("RUNNING");
    expect(r.finishedAt).toBeNull();
    expect([r.pagesCrawled, r.pagesDiscovered]).toEqual([11, 22]);
  });

  it("avec extra : statut et date de fin écrits, pagesCrawled et pagesDiscovered intacts", async () => {
    const a = await seedAudit(t, siteId, { pagesCrawled: 11, pagesDiscovered: 22 });
    const finishedAt = new Date("2026-10-01T10:00:00.000Z");
    await sc.writeAuditTotals(a.id, { ...totals, healthScore: null }, { status: "SUCCESS", finishedAt });
    const r = await t.db.prisma.siteAudit.findUniqueOrThrow({ where: { id: a.id } });
    expect(r.status).toBe("SUCCESS");
    expect(r.finishedAt?.toISOString()).toBe(finishedAt.toISOString());
    expect(r.healthScore).toBeNull();
    expect(r.optimizationScore).toBe(14.5);
    expect([r.pagesCrawled, r.pagesDiscovered]).toEqual([11, 22]);
  });
});
