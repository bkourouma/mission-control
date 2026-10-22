import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrawlContext, CrawlResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import type { JobDeps } from "@/lib/seo/audit/job-run";

/** Minuteurs du job d'audit contre une VRAIE base SQLite temporaire ; le robot est simulé, aucun réseau. */

let dir: string;
let db: typeof import("@/lib/db");
let tick: typeof import("@/lib/seo/audit/job-tick");
let queue: typeof import("@/lib/seo/audit/job-queue");
let sched: typeof import("@/lib/seo/audit/schedule");

const NOW = new Date("2026-10-21T15:00:00Z");
const min = (n: number) => n * 60_000;

let seq = 0;
const makeSite = async () => {
  seq++;
  return (await db.prisma.site.create({ data: { name: `Site ${seq}`, domain: `site${seq}.com`, scopeValue: `site${seq}.com` } })).id;
};
const makeAudit = (siteId: string, extra: Record<string, unknown> = {}) => db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "QUEUED", queuedAt: new Date(), ...extra } });
const reload = (id: string) => db.prisma.siteAudit.findUniqueOrThrow({ where: { id } });

const result = (): CrawlResult => ({
  outcome: "completed",
  pagesDiscovered: 2,
  pagesCrawled: 2,
  limitReached: false,
  externalProbes: 0,
  truncatedPages: { count: 0, urls: [] },
  facts: {} as CrawlResult["facts"],
  links: { storedLinks: 0, internalLinks: 0, brokenInternalLinks: 0, orphanPages: 0 },
});

function makeDeps(over: Partial<JobDeps> = {}): Partial<JobDeps> {
  return {
    runCrawl: async () => result(),
    finalizeAudit: async (id) => {
      await db.prisma.siteAudit.updateMany({ where: { id, status: "RUNNING" }, data: { status: "SUCCESS", finishedAt: new Date() } });
    },
    runSpeedMeasures: async () => {},
    applyRetention: async () => {},
    createStore: () => ({ savePages: async () => {}, finalizeLinks: async () => ({ storedLinks: 0, internalLinks: 0, brokenInternalLinks: 0, orphanPages: 0 }) }),
    createFetcher: () => ({}) as GuardedFetcher,
    chromiumPath: () => null,
    dashboardUrl: () => "https://tableau.exemple.test",
    ...over,
  };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-job-tick-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  tick = await import("@/lib/seo/audit/job-tick");
  queue = await import("@/lib/seo/audit/job-queue");
  sched = await import("@/lib/seo/audit/schedule");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.siteAudit.deleteMany({});
  await db.prisma.site.deleteMany({});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("scheduleAudits", () => {
  it("met en file un audit dû et clôt un audit abandonné", async () => {
    const neuf = await makeSite();
    const abandonne = await makeSite();
    const vieux = await makeAudit(abandonne, {
      status: "RUNNING",
      queuedAt: new Date(NOW.getTime() - min(120)),
      startedAt: new Date(NOW.getTime() - min(100)),
      heartbeatAt: new Date(NOW.getTime() - min(90)),
    });
    const r = await tick.scheduleAudits(NOW);
    expect(r.failedStale).toBe(1);
    expect(r.enqueued).toBeGreaterThanOrEqual(1);
    expect(await db.prisma.siteAudit.count({ where: { siteId: neuf, status: "QUEUED", trigger: "SCHEDULED" } })).toBe(1);
    const v = await reload(vieux.id);
    expect(v.status).toBe("FAILED");
    expect(v.error).toBe(queue.STALE_AUDIT_MESSAGE);
    // idempotent
    expect(await tick.scheduleAudits(NOW)).toEqual({ failedStale: 0, enqueued: 0 });
  });

  it("une erreur de la mise en file n'empêche pas la clôture des audits abandonnés", async () => {
    const s = await makeSite();
    const vieux = await makeAudit(s, { status: "RUNNING", startedAt: new Date(NOW.getTime() - min(100)), heartbeatAt: new Date(NOW.getTime() - min(90)) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db.prisma.site, "findMany").mockRejectedValueOnce(new Error("base occupée"));
    const r = await tick.scheduleAudits(NOW);
    expect(r.failedStale).toBe(1);
    expect((await reload(vieux.id)).status).toBe("FAILED");
  });
});

describe("runAuditQueue", () => {
  it("traite deux audits en file à la suite", async () => {
    const a = await makeAudit(await makeSite(), { queuedAt: new Date(NOW.getTime() - 2000) });
    const b = await makeAudit(await makeSite(), { queuedAt: new Date(NOW.getTime() - 1000) });
    const order: string[] = [];
    const n = await tick.runAuditQueue(
      makeDeps({
        runCrawl: async (ctx: CrawlContext) => {
          order.push(ctx.auditId);
          return result();
        },
      }),
    );
    expect(n).toBe(2);
    expect(order).toEqual([a.id, b.id]);
    expect((await reload(a.id)).status).toBe("SUCCESS");
    expect((await reload(b.id)).status).toBe("SUCCESS");
    expect(await tick.runAuditQueue(makeDeps())).toBe(0);
  });

  it("un seul audit RUNNING : deux appels simultanés ne lancent pas deux explorations en même temps", async () => {
    await makeAudit(await makeSite(), { queuedAt: new Date(NOW.getTime() - 2000) });
    await makeAudit(await makeSite(), { queuedAt: new Date(NOW.getTime() - 1000) });
    let active = 0;
    let maxActive = 0;
    let crawls = 0;
    const deps = makeDeps({
      runCrawl: async () => {
        crawls++;
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 80));
        active--;
        return result();
      },
    });
    const [x, y] = await Promise.all([tick.runAuditQueue(deps), tick.runAuditQueue(deps)]);
    expect(maxActive).toBe(1);
    expect(crawls).toBe(2);
    expect(x + y).toBe(2);
  });

  it("relance l'erreur de prise en charge (base occupée) quand aucun audit n'a été traité", async () => {
    await makeAudit(await makeSite());
    const claim = vi.spyOn(db.prisma, "$transaction").mockRejectedValueOnce(new Error("database is locked"));
    await expect(tick.runAuditQueue(makeDeps())).rejects.toThrow("database is locked");
    claim.mockRestore();
    expect(await tick.runAuditQueue(makeDeps())).toBe(1);
  });
});

describe("interruptRunningAudit", () => {
  it("sans audit en cours : aucun effet", async () => {
    const a = await makeAudit(await makeSite(), { status: "RUNNING", startedAt: new Date(), heartbeatAt: new Date() });
    await tick.interruptRunningAudit();
    expect((await reload(a.id)).status).toBe("RUNNING");
  });

  it("marque l'audit en cours FAILED avec le préfixe d'interruption et arrête le crawl simulé", async () => {
    const siteId = await makeSite();
    const a = await makeAudit(siteId);
    let sawStop = false;
    let started!: () => void;
    const crawlStarted = new Promise<void>((r) => (started = r));
    const calls: string[] = [];
    const deps = makeDeps({
      finalizeAudit: async () => {
        calls.push("finalize");
      },
      runCrawl: async (ctx: CrawlContext) => {
        started();
        for (let i = 0; i < 200; i++) {
          if (await ctx.shouldCancel?.()) {
            sawStop = true;
            return { ...result(), outcome: "canceled" };
          }
          await new Promise((r) => setTimeout(r, 10));
        }
        return result();
      },
    });
    const queueRun = tick.runAuditQueue(deps);
    await crawlStarted;
    await tick.interruptRunningAudit();
    expect(await queueRun).toBe(1);
    expect(sawStop).toBe(true);
    expect(calls).toEqual([]);
    const r = await reload(a.id);
    expect(r.status).toBe("FAILED");
    expect(r.error?.startsWith(sched.AUDIT_INTERRUPTED_PREFIX)).toBe(true);
    expect(r.error).toBe("Audit interrompu : le serveur s'est arrêté. Il sera relancé automatiquement.");
    expect(r.finishedAt).not.toBeNull();
  });
});
