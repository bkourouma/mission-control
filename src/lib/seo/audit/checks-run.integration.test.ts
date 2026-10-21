import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** finalizeAudit et reevaluateAudit (bouchons) contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let run: typeof import("@/lib/seo/audit/checks-run");
let siteId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-checks-run-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  run = await import("@/lib/seo/audit/checks-run");
  siteId = (await db.prisma.site.create({ data: { name: "Test", domain: "exemple.com", scopeValue: "exemple.com" } })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const makeAudit = (pagesCrawled: number, extra: Record<string, unknown> = {}) =>
  db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "RUNNING", startedAt: new Date(), pagesCrawled, errorCount: 5, ...extra } });

describe("finalizeAudit (bouchon)", () => {
  it("passe en SUCCESS avec compteurs à 0 et un score non nul", async () => {
    const a = await makeAudit(3);
    await run.finalizeAudit(a.id);
    const r = await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: a.id } });
    expect(r.status).toBe("SUCCESS");
    expect(r.finishedAt).not.toBeNull();
    expect([r.errorCount, r.warningCount, r.noticeCount]).toEqual([0, 0, 0]);
    expect(r.healthScore).toBe(100);
  });

  it("laisse le score à null sans page explorée", async () => {
    const a = await makeAudit(0);
    await run.finalizeAudit(a.id);
    const r = await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: a.id } });
    expect(r.status).toBe("SUCCESS");
    expect(r.healthScore).toBeNull();
  });

  it("lève une erreur claire pour un audit inconnu", async () => {
    await expect(run.finalizeAudit("inconnu")).rejects.toThrow("Audit introuvable");
  });
});

describe("reevaluateAudit (bouchon)", () => {
  it("recalcule compteurs et score sans changer statut ni finishedAt", async () => {
    const fin = new Date("2026-10-01T00:00:00Z");
    const a = await makeAudit(3, { status: "SUCCESS", finishedAt: fin });
    await run.reevaluateAudit(a.id);
    const r = await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: a.id } });
    expect(r.status).toBe("SUCCESS");
    expect(r.finishedAt?.getTime()).toBe(fin.getTime());
    expect(r.errorCount).toBe(0);
    expect(r.healthScore).toBe(100);
  });

  it("score null sans page, et erreur pour un audit inconnu", async () => {
    const a = await makeAudit(0);
    await run.reevaluateAudit(a.id);
    expect((await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: a.id } })).healthScore).toBeNull();
    await expect(run.reevaluateAudit("inconnu")).rejects.toThrow("Audit introuvable");
  });
});
