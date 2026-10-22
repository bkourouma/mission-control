import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Chargeur de l'écran « Problèmes » contre une VRAIE base SQLite temporaire (migrations réelles) : aucun audit,
 * audits purgés, audit en échec seul, audit normal (comptes, audit précédent, recalcul), site inconnu.
 */

// Recalcul : état contrôlé par le test (le vrai module lance une réévaluation de fond).
const recalculating = new Set<string>();
vi.mock("@/lib/seo/audit/checks-logic-recalc", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/audit/checks-logic-recalc")>();
  return { ...original, isRecalculating: (auditId: string) => recalculating.has(auditId) };
});

let dir: string;
let db: typeof import("@/lib/db");
let loader: typeof import("./problems-data");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-problems-data-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  loader = await import("./problems-data");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  recalculating.clear();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.site.deleteMany();
});

const addSite = (name = "Alpha") => db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci" } });

type AuditInit = { status?: "SUCCESS" | "FAILED"; startedAt: string; purged?: boolean; error?: string; errors?: number; warnings?: number; notices?: number };
const addAudit = (siteId: string, a: AuditInit) =>
  db.prisma.siteAudit.create({
    data: {
      siteId,
      status: a.status ?? "SUCCESS",
      trigger: "MANUAL",
      startedAt: new Date(a.startedAt),
      finishedAt: new Date(a.startedAt),
      healthScore: a.status === "FAILED" ? null : 80,
      errorCount: a.errors ?? 0,
      warningCount: a.warnings ?? 0,
      noticeCount: a.notices ?? 0,
      error: a.error ?? null,
      detailsPurgedAt: a.purged ? new Date("2026-10-01T00:00:00Z") : null,
    },
  });

/** Une page et un problème par adresse donnée (le même contrôle sur chaque page). */
async function addIssues(auditId: string, checkId: string, severity: "ERROR" | "WARNING" | "NOTICE", urls: string[]) {
  for (const url of urls) {
    const page = await db.prisma.auditPage.upsert({ where: { auditId_url: { auditId, url } }, create: { auditId, url, statusCode: 200 }, update: {} });
    await db.prisma.auditIssue.create({ data: { auditId, checkId, pageId: page.id, severity } });
  }
}

describe("loadProblems", () => {
  it("site inconnu : état « introuvable »", async () => {
    expect(await loader.loadProblems("site-inconnu")).toEqual({ kind: "not-found" });
  });

  it("aucun audit : « Aucun audit »", async () => {
    const site = await addSite();
    expect(await loader.loadProblems(site.id)).toEqual({ kind: "no-audit" });
  });

  it("audit en échec seul : « Aucun audit » (aucun audit terminé)", async () => {
    const site = await addSite();
    await addAudit(site.id, { status: "FAILED", startedAt: "2026-10-10T00:00:00Z", error: "Le site n'a pas répondu." });
    expect(await loader.loadProblems(site.id)).toEqual({ kind: "no-audit" });
  });

  it("dernier audit réussi purgé, aucun autre lisible : état « purgé »", async () => {
    const site = await addSite();
    await addAudit(site.id, { startedAt: "2026-10-01T00:00:00Z", purged: true });
    await addAudit(site.id, { startedAt: "2026-10-05T00:00:00Z", purged: true });
    expect(await loader.loadProblems(site.id)).toEqual({ kind: "purged" });
  });

  it("audits purgés et un audit en échec : toujours « purgé »", async () => {
    const site = await addSite();
    await addAudit(site.id, { startedAt: "2026-10-01T00:00:00Z", purged: true });
    await addAudit(site.id, { status: "FAILED", startedAt: "2026-10-09T00:00:00Z", error: "Échec." });
    expect(await loader.loadProblems(site.id)).toEqual({ kind: "purged" });
  });

  it("audit normal : comptes, pages, audit précédent, contrôles du catalogue", async () => {
    const site = await addSite();
    const prev = await addAudit(site.id, { startedAt: "2026-10-01T00:00:00Z", errors: 5, warnings: 2, notices: 1 });
    const last = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z", errors: 3, warnings: 1, notices: 0 });
    await addIssues(prev.id, "page-http-4xx", "ERROR", ["https://a.com/1"]);
    await addIssues(last.id, "page-http-4xx", "ERROR", ["https://a.com/1", "https://a.com/2", "https://a.com/3"]);
    await addIssues(last.id, "page-too-deep", "WARNING", ["https://a.com/1"]);

    const r = await loader.loadProblems(site.id);
    expect(r.kind).toBe("ready");
    if (r.kind !== "ready") return;
    const d = r.data;
    expect(d.siteId).toBe(site.id);
    expect(d.auditId).toBe(last.id);
    expect(d.recalculating).toBe(false);
    expect(d.linksTruncated).toBe(false);
    expect(d.totals).toEqual({ checks: 2, occurrences: 4, error: 3, warning: 1, notice: 0 });
    expect(d.previousCounts).toEqual({ error: 5, warning: 2, notice: 1 });
    expect(d.issues.map((i) => [i.checkId, i.severity, i.pages, i.occurrences, i.newCount])).toEqual([
      ["page-http-4xx", "ERROR", 3, 3, 2],
      ["page-too-deep", "WARNING", 1, 1, 1],
    ]);
    expect(d.checks.length).toBeGreaterThan(50);
    expect(d.customChecks).toEqual([]);
  });

  it("l'audit précédent est le plus récent audit réussi avant celui affiché, jamais un échec", async () => {
    const site = await addSite();
    await addAudit(site.id, { startedAt: "2026-10-01T00:00:00Z", errors: 9 });
    await addAudit(site.id, { status: "FAILED", startedAt: "2026-10-05T00:00:00Z", error: "Échec." });
    const last = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z", errors: 1 });
    await addIssues(last.id, "page-http-4xx", "ERROR", ["https://a.com/1"]);
    const r = await loader.loadProblems(site.id);
    expect(r.kind === "ready" && r.data.previousCounts).toEqual({ error: 9, warning: 0, notice: 0 });
  });

  it("recalcul en cours : « recalculating » vrai", async () => {
    const site = await addSite();
    const last = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z" });
    recalculating.add(last.id);
    const r = await loader.loadProblems(site.id);
    expect(r.kind === "ready" && r.data.recalculating).toBe(true);
  });

  it("audit précédent purgé : « nouveaux » vaut null (« — »), compteurs précédents conservés", async () => {
    const site = await addSite();
    await addAudit(site.id, { startedAt: "2026-10-01T00:00:00Z", purged: true, errors: 4 });
    const last = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z", errors: 2 });
    await addIssues(last.id, "page-http-4xx", "ERROR", ["https://a.com/1", "https://a.com/2"]);
    const r = await loader.loadProblems(site.id);
    expect(r.kind).toBe("ready");
    if (r.kind !== "ready") return;
    expect(r.data.issues[0].newCount).toBeNull();
    expect(r.data.previousCounts).toEqual({ error: 4, warning: 0, notice: 0 });
  });

  it("premier audit : aucun audit précédent, « nouveaux » null", async () => {
    const site = await addSite();
    const only = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z", errors: 1 });
    await addIssues(only.id, "page-http-4xx", "ERROR", ["https://a.com/1"]);
    const r = await loader.loadProblems(site.id);
    expect(r.kind).toBe("ready");
    if (r.kind !== "ready") return;
    expect(r.data.previousCounts).toBeNull();
    expect(r.data.issues[0].newCount).toBeNull();
  });
});
