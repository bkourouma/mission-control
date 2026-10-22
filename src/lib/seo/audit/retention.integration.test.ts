import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** Rétention des audits (retention.ts) contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let ret: typeof import("@/lib/seo/audit/retention");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-retention-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ret = await import("@/lib/seo/audit/retention");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-10-21T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);

const newSite = async (domain: string) => (await db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } })).id;

/** Un audit avec `pages` pages, `pages` liens et `pages` problèmes (un par page). */
async function makeAudit(siteId: string, status: "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "CANCELED", startedAt: Date | null, extra: Record<string, unknown> = {}, pages = 4) {
  const a = await db.prisma.siteAudit.create({
    data: { siteId, trigger: "SCHEDULED", status, startedAt, queuedAt: startedAt ?? NOW, healthScore: 77, errorCount: 3, warningCount: 2, noticeCount: 1, pagesCrawled: pages, siteFacts: '{"scopeDomain":"x"}', ...extra },
  });
  for (let i = 0; i < pages; i++) {
    const p = await db.prisma.auditPage.create({ data: { auditId: a.id, url: `https://x.test/${a.id}/${i}` } });
    await db.prisma.auditLink.create({ data: { auditId: a.id, fromPageId: p.id, toUrl: `https://x.test/${a.id}/${(i + 1) % pages}`, isInternal: true } });
    await db.prisma.auditIssue.create({ data: { auditId: a.id, checkId: "title-missing", pageId: p.id, severity: "ERROR" } });
  }
  return a.id;
}

const counts = async (auditId: string) => ({
  pages: await db.prisma.auditPage.count({ where: { auditId } }),
  links: await db.prisma.auditLink.count({ where: { auditId } }),
  issues: await db.prisma.auditIssue.count({ where: { auditId } }),
});
const purged = async (auditId: string) => (await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: auditId } })).detailsPurgedAt !== null;

describe("applyRetention", () => {
  it("expose les constantes", () => {
    expect(ret.KEEP_AUDITS).toBe(10);
    expect(ret.FAILED_RETENTION_DAYS).toBe(7);
  });

  it("12 audits réussis : les 2 plus anciens sont purgés, les 7 intermédiaires perdent leurs liens, les 3 derniers sont intacts ; score, compteurs et siteFacts conservés", async () => {
    const siteId = await newSite("douze.test");
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(await makeAudit(siteId, "SUCCESS", daysAgo(i + 1))); // ids[0] : le plus récent
    const speed = await db.prisma.pageSpeedMeasure.create({ data: { siteId, auditId: ids[11], url: "https://x.test/", device: "MOBILE", date: "2026-10-01" } });

    const r = await ret.applyRetention(siteId, { now: NOW });
    expect(r.purgedAudits).toBe(2);
    expect(r.deleted).toEqual({ links: 8 + 28, issues: 8, pages: 8 });
    for (const id of ids.slice(10)) {
      expect(await counts(id)).toEqual({ pages: 0, links: 0, issues: 0 });
      const row = await db.prisma.siteAudit.findUniqueOrThrow({ where: { id } });
      expect(row.detailsPurgedAt).toEqual(NOW);
      expect([row.healthScore, row.errorCount, row.warningCount, row.noticeCount, row.pagesCrawled, row.siteFacts]).toEqual([77, 3, 2, 1, 4, '{"scopeDomain":"x"}']);
    }
    for (const id of ids.slice(0, 3)) {
      expect(await counts(id)).toEqual({ pages: 4, links: 4, issues: 4 });
      expect(await purged(id)).toBe(false);
    }
    for (const id of ids.slice(3, 10)) {
      expect(await counts(id)).toEqual({ pages: 4, links: 0, issues: 4 });
      expect(await purged(id)).toBe(false);
    }
    // Mesure PageSpeed conservée (le lien vers l'audit aussi : la ligne SiteAudit reste).
    expect((await db.prisma.pageSpeedMeasure.findUniqueOrThrow({ where: { id: speed.id } })).auditId).toBe(ids[11]);

    // Idempotence.
    expect(await ret.applyRetention(siteId, { now: NOW })).toEqual({ purgedAudits: 0, deleted: { links: 0, issues: 0, pages: 0 } });
  });

  it("supprime liens et problèmes avant les pages, par lots de la taille demandée", async () => {
    const siteId = await newSite("ordre.test");
    const old = await makeAudit(siteId, "SUCCESS", daysAgo(30), {}, 7);
    await makeAudit(siteId, "SUCCESS", daysAgo(1));
    const spy = vi.spyOn(db.prisma, "$executeRaw");
    try {
      const r = await ret.applyRetention(siteId, { keep: 1, batchSize: 3, now: NOW });
      expect(r.deleted).toEqual({ links: 7, issues: 7, pages: 7 });
      const tables = spy.mock.calls.map((c) => ((c[0] as unknown as { strings?: string[] }).strings ?? (c[0] as unknown as string[])).join("?").match(/DELETE FROM "(\w+)"/)?.[1]);
      const lastLink = tables.lastIndexOf("AuditLink");
      const lastIssue = tables.lastIndexOf("AuditIssue");
      const firstPage = tables.indexOf("AuditPage");
      expect(lastLink).toBeLessThan(firstPage);
      expect(lastIssue).toBeLessThan(firstPage);
      expect(tables.filter((t) => t === "AuditPage").length).toBe(4); // 3 + 3 + 1, puis un lot vide
    } finally {
      spy.mockRestore();
    }
    expect(await counts(old)).toEqual({ pages: 0, links: 0, issues: 0 });
  });

  it("reprend une purge interrompue (liens déjà supprimés, pages restantes, marqueur absent)", async () => {
    const siteId = await newSite("reprise.test");
    const old = await makeAudit(siteId, "SUCCESS", daysAgo(30), {}, 6);
    await makeAudit(siteId, "SUCCESS", daysAgo(1));
    await db.prisma.auditLink.deleteMany({ where: { auditId: old } });
    await db.prisma.auditPage.deleteMany({ where: { auditId: old, url: { endsWith: "/0" } } });
    expect(await purged(old)).toBe(false);

    const r = await ret.applyRetention(siteId, { keep: 1, batchSize: 2, now: NOW });
    expect(r.purgedAudits).toBe(1);
    expect(await counts(old)).toEqual({ pages: 0, links: 0, issues: 0 });
    expect(await purged(old)).toBe(true);
  });

  it("FAILED et CANCELED : vieux de 8 jours purgés, récents (2 jours) conservés ; date de fin prioritaire", async () => {
    const siteId = await newSite("echecs.test");
    const failedOld = await makeAudit(siteId, "FAILED", daysAgo(9), { finishedAt: daysAgo(8) });
    const canceledOld = await makeAudit(siteId, "CANCELED", daysAgo(9), { finishedAt: daysAgo(8) });
    const failedNoEnd = await makeAudit(siteId, "FAILED", daysAgo(8)); // pas de date de fin : date de début
    const failedRecent = await makeAudit(siteId, "FAILED", daysAgo(2), { finishedAt: daysAgo(2) });
    const startedOldEndedRecent = await makeAudit(siteId, "FAILED", daysAgo(20), { finishedAt: daysAgo(1) });

    const r = await ret.applyRetention(siteId, { now: NOW });
    expect(r.purgedAudits).toBe(3);
    for (const id of [failedOld, canceledOld, failedNoEnd]) {
      expect(await counts(id)).toEqual({ pages: 0, links: 0, issues: 0 });
      expect(await purged(id)).toBe(true);
    }
    for (const id of [failedRecent, startedOldEndedRecent]) {
      expect(await counts(id)).toEqual({ pages: 4, links: 4, issues: 4 });
      expect(await purged(id)).toBe(false);
    }
  });

  it("ne touche jamais un audit RUNNING ou QUEUED, même ancien, ni les données d'un autre site", async () => {
    const siteId = await newSite("actifs.test");
    const other = await newSite("autre.test");
    const running = await makeAudit(siteId, "RUNNING", daysAgo(40));
    const queued = await makeAudit(siteId, "QUEUED", null, { queuedAt: daysAgo(40) });
    const otherOld = await makeAudit(other, "SUCCESS", daysAgo(100));
    const otherFailed = await makeAudit(other, "FAILED", daysAgo(100), { finishedAt: daysAgo(99) });
    for (let i = 0; i < 3; i++) await makeAudit(siteId, "SUCCESS", daysAgo(i + 1));

    const r = await ret.applyRetention(siteId, { keep: 1, now: NOW });
    expect(r.purgedAudits).toBe(2); // les deux plus anciens des trois SUCCESS
    for (const id of [running, queued, otherOld, otherFailed]) {
      expect(await counts(id)).toEqual({ pages: 4, links: 4, issues: 4 });
      expect(await purged(id)).toBe(false);
    }
  });

  it("ne repurge pas un audit déjà purgé et le compte quand même dans le classement des audits conservés", async () => {
    const siteId = await newSite("deja.test");
    const already = await makeAudit(siteId, "SUCCESS", daysAgo(1), { detailsPurgedAt: daysAgo(0.5) }, 0);
    const kept = await makeAudit(siteId, "SUCCESS", daysAgo(2));
    const r = await ret.applyRetention(siteId, { keep: 2, now: NOW });
    expect(r.purgedAudits).toBe(0);
    expect(await counts(kept)).toEqual({ pages: 4, links: 4, issues: 4 });
    expect((await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: already } })).detailsPurgedAt).toEqual(daysAgo(0.5));
  });
});
