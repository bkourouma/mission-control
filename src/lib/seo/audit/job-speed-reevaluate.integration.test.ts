import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Demande de réévaluation après la série PageSpeed, contre une VRAIE base SQLite temporaire ; la série elle-même est simulée. */

const state = vi.hoisted(() => ({ impl: (async () => ({ message: null })) as (siteId: string, opts: { auditId?: string }) => Promise<{ message: string | null }> }));
vi.mock("../speed/measure", () => ({ runSpeedSeries: (siteId: string, opts: { auditId?: string }) => state.impl(siteId, opts) }));

let dir: string;
let db: typeof import("@/lib/db");
let speed: typeof import("@/lib/seo/audit/speed-run");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-job-speed-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  speed = await import("@/lib/seo/audit/speed-run");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let siteId: string;
beforeEach(async () => {
  await db.prisma.siteAudit.deleteMany({});
  await db.prisma.site.deleteMany({});
  siteId = (await db.prisma.site.create({ data: { name: "Site vitesse", domain: "vitesse.test", scopeValue: "vitesse.test" } })).id;
  state.impl = async () => ({ message: null });
});

const makeAudit = (extra: Record<string, unknown> = {}) =>
  db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS", startedAt: new Date(), finishedAt: new Date(), ...extra } });
const requested = async (id: string) => (await db.prisma.siteAudit.findUniqueOrThrow({ where: { id } })).reevaluateRequestedAt;
const writeMeasure = (auditId: string, error: string | null = null) =>
  db.prisma.pageSpeedMeasure.create({ data: { siteId, auditId, url: "https://vitesse.test/", device: "MOBILE", date: "2026-10-21", error } });

describe("runSpeedMeasures : réévaluation des contrôles pagespeed-*", () => {
  it("série qui écrit une mesure : reevaluateRequestedAt est posé", async () => {
    const a = await makeAudit();
    state.impl = async (_s, opts) => {
      await writeMeasure(opts.auditId!);
      return { message: null };
    };
    await speed.runSpeedMeasures(siteId, { auditId: a.id });
    expect(await requested(a.id)).not.toBeNull();
  });

  it("série qui n'écrit rien : colonne nulle", async () => {
    const a = await makeAudit();
    await speed.runSpeedMeasures(siteId, { auditId: a.id });
    expect(await requested(a.id)).toBeNull();
  });

  it("série dont les seules mesures sont en erreur : colonne nulle", async () => {
    const a = await makeAudit();
    state.impl = async (_s, opts) => {
      await writeMeasure(opts.auditId!, "quota dépassé");
      return { message: null };
    };
    await speed.runSpeedMeasures(siteId, { auditId: a.id });
    expect(await requested(a.id)).toBeNull();
  });

  it("audit purgé : rien", async () => {
    const a = await makeAudit({ detailsPurgedAt: new Date() });
    state.impl = async (_s, opts) => {
      await writeMeasure(opts.auditId!);
      return { message: null };
    };
    await speed.runSpeedMeasures(siteId, { auditId: a.id });
    expect(await requested(a.id)).toBeNull();
  });

  it("audit qui n'est pas SUCCESS : rien", async () => {
    const a = await makeAudit({ status: "FAILED" });
    state.impl = async (_s, opts) => {
      await writeMeasure(opts.auditId!);
      return { message: null };
    };
    await speed.runSpeedMeasures(siteId, { auditId: a.id });
    expect(await requested(a.id)).toBeNull();
  });

  it("sans auditId : aucune demande, et une série qui lève ne lève pas", async () => {
    const a = await makeAudit();
    state.impl = async () => {
      throw new Error("boum");
    };
    await expect(speed.runSpeedMeasures(siteId)).resolves.toBeUndefined();
    expect(await requested(a.id)).toBeNull();
  });
});
