import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Lecture groupée de la santé du site contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let health: typeof import("@/lib/seo/dashboard-health");
let db: typeof import("@/lib/db");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-dashboard-health-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  health = await import("@/lib/seo/dashboard-health");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.site.deleteMany();
});

const addSite = (name: string) => db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci" } });

type Status = "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "CANCELED";
const addAudit = (
  siteId: string,
  status: Status,
  over: { finishedAt?: string; healthScore?: number | null; optimizationScore?: number | null; error?: string; errorCount?: number; pagesCrawled?: number; purged?: boolean } = {},
) =>
  db.prisma.siteAudit.create({
    data: {
      siteId,
      status,
      trigger: "MANUAL",
      finishedAt: over.finishedAt ? new Date(over.finishedAt) : null,
      healthScore: over.healthScore ?? null,
      optimizationScore: over.optimizationScore ?? null,
      errorCount: over.errorCount ?? 0,
      pagesCrawled: over.pagesCrawled ?? 0,
      error: over.error ?? null,
      detailsPurgedAt: over.purged ? new Date("2026-10-15T00:00:00Z") : null,
    },
  });

describe("loadHealthBlocks", () => {
  it("liste vide et site sans audit", async () => {
    expect((await health.loadHealthBlocks([])).size).toBe(0);
    const a = await addSite("Alpha");
    const m = await health.loadHealthBlocks([a.id, "inconnu"]);
    expect(m.get(a.id)).toEqual({ state: "NO_AUDIT" });
    expect(m.get("inconnu")).toEqual({ state: "NO_AUDIT" });
  });

  it("dernier et précédent audits réussis par date de fin ; un audit purgé garde son score", async () => {
    const a = await addSite("Alpha");
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-01T08:00:00Z", healthScore: 50, purged: true, pagesCrawled: 10 });
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 70, errorCount: 3, pagesCrawled: 40 });
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-05T08:00:00Z", healthScore: 60, purged: true });
    await addAudit(a.id, "FAILED", { finishedAt: "2026-10-12T08:00:00Z", error: "Échec." });
    await addAudit(a.id, "CANCELED", { finishedAt: "2026-10-13T08:00:00Z" });
    const block = (await health.loadHealthBlocks([a.id])).get(a.id);
    expect(block).toMatchObject({ state: "OK", score: 70, band: "moyen", previousScore: 60, change: 10, errors: 3, pagesCrawled: 40, finishedAt: "2026-10-10T08:00:00.000Z", running: false });
  });

  it("score null : aucun zéro inventé", async () => {
    const a = await addSite("Alpha");
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: null });
    expect((await health.loadHealthBlocks([a.id])).get(a.id)).toMatchObject({ state: "OK", score: null, band: null, change: null });
  });

  it("score d'optimisation lu depuis la base : celui du dernier audit réussi ; null (audit antérieur) conservé", async () => {
    const a = await addSite("Alpha");
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-01T08:00:00Z", healthScore: 60, optimizationScore: 30 });
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 90, optimizationScore: 58 });
    const b = await addSite("Bravo");
    await addAudit(b.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 70 });
    const m = await health.loadHealthBlocks([a.id, b.id]);
    expect(m.get(a.id)).toMatchObject({ state: "OK", score: 90, optimizationScore: 58 });
    expect(m.get(b.id)).toMatchObject({ state: "OK", score: 70, optimizationScore: null });
  });

  it("audit en cours : RUNNING sans audit réussi, `running` avec un audit réussi ; en file distinguée", async () => {
    const [a, b, c] = [await addSite("Alpha"), await addSite("Bravo"), await addSite("Charlie")];
    await addAudit(a.id, "RUNNING");
    await addAudit(b.id, "QUEUED");
    await addAudit(c.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 80 });
    await addAudit(c.id, "QUEUED");
    const m = await health.loadHealthBlocks([a.id, b.id, c.id]);
    expect(m.get(a.id)).toEqual({ state: "RUNNING", queued: false });
    expect(m.get(b.id)).toEqual({ state: "RUNNING", queued: true });
    expect(m.get(c.id)).toMatchObject({ state: "OK", score: 80, running: true });
  });

  it("échec sans audit réussi : FAILED avec le message du plus récent ; un audit annulé seul : aucun audit", async () => {
    const [a, b] = [await addSite("Alpha"), await addSite("Bravo")];
    await db.prisma.siteAudit.create({ data: { siteId: a.id, status: "FAILED", trigger: "MANUAL", queuedAt: new Date("2026-10-01T00:00:00Z"), error: "Ancien échec." } });
    await db.prisma.siteAudit.create({ data: { siteId: a.id, status: "FAILED", trigger: "MANUAL", queuedAt: new Date("2026-10-09T00:00:00Z"), error: "Le site n'a pas répondu." } });
    await addAudit(b.id, "CANCELED");
    const m = await health.loadHealthBlocks([a.id, b.id]);
    expect(m.get(a.id)).toEqual({ state: "FAILED", message: "Le site n'a pas répondu." });
    expect(m.get(b.id)).toEqual({ state: "NO_AUDIT" });
  });

  it("plus de deux audits réussis : seuls les deux derniers comptent, le plus ancien n'influence rien", async () => {
    const a = await addSite("Alpha");
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-08-01T08:00:00Z", healthScore: 5, errorCount: 999, pagesCrawled: 1 });
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-09-01T08:00:00Z", healthScore: 40, purged: true });
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 90, errorCount: 2 });
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-01T08:00:00Z", healthScore: 85, purged: true });
    const block = (await health.loadHealthBlocks([a.id])).get(a.id);
    expect(block).toMatchObject({ state: "OK", score: 90, previousScore: 85, change: 5, errors: 2, finishedAt: "2026-10-10T08:00:00.000Z" });
  });

  it("un seul audit réussi : pas de variation", async () => {
    const a = await addSite("Alpha");
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 77 });
    expect((await health.loadHealthBlocks([a.id])).get(a.id)).toMatchObject({ state: "OK", score: 77, previousScore: null, change: null });
  });

  it("30 sites : même nombre de requêtes qu'un seul site, et chaque audit reste chez son site", async () => {
    let calls = 0;
    const raw = db.prisma.$queryRawUnsafe.bind(db.prisma);
    const many = db.prisma.siteAudit.findMany.bind(db.prisma.siteAudit);
    (db.prisma as { $queryRawUnsafe: unknown }).$queryRawUnsafe = (...args: unknown[]) => {
      calls++;
      return (raw as (...a: unknown[]) => unknown)(...args);
    };
    (db.prisma.siteAudit as { findMany: unknown }).findMany = (...args: unknown[]) => {
      calls++;
      return (many as (...a: unknown[]) => unknown)(...args);
    };
    const count = async (ids: string[]) => {
      calls = 0;
      const m = await health.loadHealthBlocks(ids);
      return { calls, m };
    };
    try {
      const first = await addSite("Un");
      await addAudit(first.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 10 });
      const one = await count([first.id]);
      const ids = [first.id];
      for (let i = 1; i < 30; i++) {
        const s = await addSite(`Site${i}`);
        ids.push(s.id);
        await addAudit(s.id, "SUCCESS", { finishedAt: "2026-10-01T08:00:00Z", healthScore: 100 - i });
        await addAudit(s.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 50 + i });
      }
      const all = await count(ids);
      expect(all.calls).toBe(one.calls);
      expect(all.m.get(first.id)).toMatchObject({ score: 10, previousScore: null });
      for (let i = 1; i < 30; i++) expect(all.m.get(ids[i])).toMatchObject({ score: 50 + i, previousScore: 100 - i });
    } finally {
      (db.prisma as { $queryRawUnsafe: unknown }).$queryRawUnsafe = raw;
      (db.prisma.siteAudit as { findMany: unknown }).findMany = many;
    }
  });

  it("chaque site reçoit son propre bloc", async () => {
    const [a, b] = [await addSite("Alpha"), await addSite("Bravo")];
    await addAudit(a.id, "SUCCESS", { finishedAt: "2026-10-10T08:00:00Z", healthScore: 95 });
    await addAudit(b.id, "SUCCESS", { finishedAt: "2026-10-11T08:00:00Z", healthScore: 20 });
    const m = await health.loadHealthBlocks([a.id, b.id]);
    expect(m.get(a.id)).toMatchObject({ score: 95, band: "excellent" });
    expect(m.get(b.id)).toMatchObject({ score: 20, band: "faible" });
  });
});
