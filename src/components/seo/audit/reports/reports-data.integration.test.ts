import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_CHECKS } from "@/lib/seo/audit/checks-catalog";
import type { AuditReportId } from "@/lib/seo/audit/types";

/**
 * Chargeur de l'écran « Rapports thématiques » contre une VRAIE base SQLite temporaire (migrations réelles) : états
 * vides, grille des huit rapports, détail d'un rapport (contrôles en problème, sains, désactivés), répartitions.
 */

// Recalcul : état contrôlé par le test (le vrai module lance une réévaluation de fond).
const recalculating = new Set<string>();
vi.mock("@/lib/seo/audit/checks-logic-recalc", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/audit/checks-logic-recalc")>();
  return { ...original, isRecalculating: (auditId: string) => recalculating.has(auditId) };
});

let dir: string;
let db: typeof import("@/lib/db");
let loader: typeof import("./reports-data");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-reports-data-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  loader = await import("./reports-data");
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

type AuditInit = { status?: "SUCCESS" | "FAILED"; startedAt: string; purged?: boolean; error?: string };
const addAudit = (siteId: string, a: AuditInit) =>
  db.prisma.siteAudit.create({
    data: {
      siteId,
      status: a.status ?? "SUCCESS",
      trigger: "MANUAL",
      startedAt: new Date(a.startedAt),
      finishedAt: new Date(a.startedAt),
      healthScore: a.status === "FAILED" ? null : 80,
      error: a.error ?? null,
      detailsPurgedAt: a.purged ? new Date("2026-10-01T00:00:00Z") : null,
    },
  });

type PageInit = { depth?: number | null; statusCode?: number | null; responseMs?: number | null; schemaTypes?: string[] };
const addPage = (auditId: string, url: string, p: PageInit = {}) =>
  db.prisma.auditPage.create({
    data: {
      auditId,
      url,
      statusCode: p.statusCode === undefined ? 200 : p.statusCode,
      depth: p.depth === undefined ? 0 : p.depth,
      responseMs: p.responseMs ?? null,
      schemaTypes: JSON.stringify(p.schemaTypes ?? []),
    },
  });
const addIssue = (auditId: string, checkId: string, severity: "ERROR" | "WARNING" | "NOTICE", pageId: number | null) =>
  db.prisma.auditIssue.create({ data: { auditId, checkId, pageId, severity } });

describe("loadReportsData : états", () => {
  it("site inconnu : erreur de lecture avec le message du serveur", async () => {
    expect(await loader.loadReportsData("site-inconnu", null)).toEqual({ status: "error", message: "Site introuvable." });
  });

  it("aucun audit : « none »", async () => {
    const site = await addSite();
    expect(await loader.loadReportsData(site.id, null)).toEqual({ status: "none" });
  });

  it("audit en échec seul : « none »", async () => {
    const site = await addSite();
    await addAudit(site.id, { status: "FAILED", startedAt: "2026-10-10T00:00:00Z", error: "Échec." });
    expect(await loader.loadReportsData(site.id, null)).toEqual({ status: "none" });
  });

  it("dernier audit réussi purgé, aucun autre lisible : « purged »", async () => {
    const site = await addSite();
    await addAudit(site.id, { startedAt: "2026-10-01T00:00:00Z", purged: true });
    await addAudit(site.id, { status: "FAILED", startedAt: "2026-10-09T00:00:00Z", error: "Échec." });
    expect(await loader.loadReportsData(site.id, null)).toEqual({ status: "purged" });
  });
});

describe("loadReportsData : grille", () => {
  it("huit rapports avec leurs compteurs et le nombre de contrôles actifs", async () => {
    const site = await addSite();
    const audit = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z" });
    const p1 = await addPage(audit.id, "https://a.com/1");
    const p2 = await addPage(audit.id, "https://a.com/2");
    await addIssue(audit.id, "page-http-4xx", "ERROR", p1.id);
    await addIssue(audit.id, "page-http-4xx", "ERROR", p2.id);
    await addIssue(audit.id, "page-too-deep", "WARNING", p1.id);
    await addIssue(audit.id, "robots-missing", "WARNING", null);
    await db.prisma.siteCheckOverride.create({ data: { siteId: site.id, checkId: "url-uppercase", enabled: false } });
    recalculating.add(audit.id);

    const r = await loader.loadReportsData(site.id, null);
    expect(r.status).toBe("ready");
    if (r.status !== "ready") return;
    expect(r.auditId).toBe(audit.id);
    expect(r.recalculating).toBe(true);
    expect(r.linksTruncated).toBe(false);
    expect(r.detail).toBeNull();
    expect(r.reports.map((x) => x.id)).toEqual(["exploration", "robots", "https", "international", "performance", "maillage", "contenu", "balisage"]);
    const exploration = r.reports.find((x) => x.id === "exploration");
    const robots = r.reports.find((x) => x.id === "robots");
    expect(exploration).toMatchObject({ errors: 2, warnings: 1, notices: 0 });
    expect(robots).toMatchObject({ errors: 0, warnings: 1, notices: 0 });
    // Contrôle désactivé : retiré du nombre de contrôles actifs de son rapport.
    const total = AUDIT_CHECKS.filter((c) => c.report === "exploration" && !c.informational).length;
    expect(exploration?.checksCount).toBe(total - 1);
  });
});

describe("loadReportsData : détail d'un rapport", () => {
  it("contrôles en problème, sains et désactivés ; problèmes d'abord, puis sains, puis désactivés", async () => {
    const site = await addSite();
    const prev = await addAudit(site.id, { startedAt: "2026-10-01T00:00:00Z" });
    const audit = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z" });
    const old = await addPage(prev.id, "https://a.com/1");
    await addIssue(prev.id, "page-http-4xx", "ERROR", old.id);
    const p1 = await addPage(audit.id, "https://a.com/1");
    const p2 = await addPage(audit.id, "https://a.com/2");
    await addIssue(audit.id, "page-http-4xx", "ERROR", p1.id);
    await addIssue(audit.id, "page-http-4xx", "ERROR", p2.id);
    await addIssue(audit.id, "sitemap-missing", "WARNING", null);
    await db.prisma.siteCheckOverride.create({ data: { siteId: site.id, checkId: "url-uppercase", enabled: false } });

    const r = await loader.loadReportsData(site.id, "exploration");
    expect(r.status).toBe("ready");
    if (r.status !== "ready" || !r.detail) throw new Error("détail attendu");
    const byId = new Map(r.detail.checks.map((c) => [c.checkId, c]));
    expect(byId.get("page-http-4xx")).toMatchObject({ state: "problem", severity: "ERROR", pages: 2, occurrences: 2, newCount: 1, scope: "page" });
    expect(byId.get("sitemap-missing")).toMatchObject({ state: "problem", severity: "WARNING", pages: 0, occurrences: 1, scope: "site" });
    expect(byId.get("page-http-5xx")).toMatchObject({ state: "ok", severity: null });
    expect(byId.get("url-uppercase")).toMatchObject({ state: "disabled", severity: null });
    const states = r.detail.checks.map((c) => c.state);
    expect(states.indexOf("ok")).toBeGreaterThan(states.lastIndexOf("problem"));
    expect(states.indexOf("disabled")).toBeGreaterThan(states.lastIndexOf("ok"));
    expect(r.detail.summary).toMatchObject({ id: "exploration", errors: 2, warnings: 1 });
    // Les contrôles informatifs n'apparaissent pas dans la liste.
    expect(r.detail.checks.every((c) => c.state !== "problem" || c.occurrences > 0)).toBe(true);
  });

  it("exploration : répartitions de profondeur et de codes HTTP calculées", async () => {
    const site = await addSite();
    const audit = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z" });
    await addPage(audit.id, "https://a.com/", { depth: 0, statusCode: 200 });
    await addPage(audit.id, "https://a.com/a", { depth: 1, statusCode: 200 });
    await addPage(audit.id, "https://a.com/b", { depth: 1, statusCode: 404 });
    await addPage(audit.id, "https://a.com/c", { depth: 3, statusCode: 301 });
    await addPage(audit.id, "https://a.com/d", { depth: 7, statusCode: 503 });
    await addPage(audit.id, "https://a.com/e", { depth: null, statusCode: null });

    const r = await loader.loadReportsData(site.id, "exploration");
    if (r.status !== "ready" || !r.detail) throw new Error("détail attendu");
    const [depth, status] = r.detail.distributions;
    expect(depth.id).toBe("depth");
    expect(depth.buckets.map((b) => [b.id, b.count])).toEqual([
      ["depth-0", 1],
      ["depth-1", 2],
      ["depth-2", 0],
      ["depth-3", 1],
      ["depth-4", 0],
      ["depth-5-plus", 1],
    ]);
    expect(depth.total).toBe(5);
    expect(status.id).toBe("status");
    expect(status.buckets.map((b) => [b.id, b.count])).toEqual([
      ["status-2xx", 2],
      ["status-3xx", 1],
      ["status-4xx", 1],
      ["status-5xx", 1],
      ["status-none", 1],
    ]);
    expect(status.total).toBe(6);
    expect(r.detail.schemaTypes).toBeNull();
  });

  it("performance : répartition des temps de réponse ; balisage : types de données structurées", async () => {
    const site = await addSite();
    const audit = await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z" });
    await addPage(audit.id, "https://a.com/", { responseMs: 100, schemaTypes: ["Organization", "WebSite"] });
    await addPage(audit.id, "https://a.com/a", { responseMs: 3000, schemaTypes: ["Organization"] });

    const perf = await loader.loadReportsData(site.id, "performance");
    if (perf.status !== "ready" || !perf.detail) throw new Error("détail attendu");
    expect(perf.detail.distributions).toHaveLength(1);
    expect(perf.detail.distributions[0].id).toBe("response-time");
    expect(perf.detail.distributions[0].total).toBe(2);

    const bal = await loader.loadReportsData(site.id, "balisage");
    if (bal.status !== "ready" || !bal.detail) throw new Error("détail attendu");
    expect(bal.detail.distributions).toEqual([]);
    expect(bal.detail.schemaTypes?.rows).toEqual([
      { type: "Organization", count: 2 },
      { type: "WebSite", count: 1 },
    ]);
  });

  it("rapport inconnu : ignoré (grille sans détail)", async () => {
    const site = await addSite();
    await addAudit(site.id, { startedAt: "2026-10-08T00:00:00Z" });
    const r = await loader.loadReportsData(site.id, "inconnu" as AuditReportId);
    expect(r.status).toBe("ready");
    expect(r.status === "ready" && r.detail).toBeNull();
  });
});
