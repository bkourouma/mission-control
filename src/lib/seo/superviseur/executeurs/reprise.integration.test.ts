import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_AUTO_RETRIES, RETRY_PENDING_PREFIX, TRANSIENT_LOG_PREFIX } from "./echecs";

/** Reprises automatiques après échec passager et remise à examiner des actions manuelles, contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let reprise: typeof import("./reprise");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-reprise-"));
  const url = toUrl(join(dir, "reprise.db"));
  writeFileSync(join(dir, "reprise.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  reprise = await import("./reprise");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.project.deleteMany();
});

const now = new Date("2026-11-18T12:00:00Z");
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(now.getTime() - ms);

let siteId: string;
let projectId: string;

async function ensureSite(): Promise<void> {
  projectId = (await db.prisma.project.create({ data: { name: "Projet" } })).id;
  siteId = (await db.prisma.site.create({ data: { name: "exemple.com", domain: "exemple.com", scopeValue: "exemple.com", umamiWebsiteId: "umami-1" } })).id;
}

async function makeRec(opts: { kind?: string; status?: string; lastError?: string | null; auto?: boolean; updatedAt?: Date; createdAt?: Date; decidedAt?: Date }): Promise<string> {
  if (!siteId || !(await db.prisma.site.findUnique({ where: { id: siteId } }))) await ensureSite();
  const run = await db.prisma.claudeRun.create({
    data: { projectId, repo: "acme/site", title: "SEO : test", status: "FAILED", auto: opts.auto ?? false },
  });
  const rec = await db.prisma.seoRecommendation.create({
    data: {
      siteId,
      source: "AUDIT",
      fingerprint: "fp-" + Math.random(),
      title: "Test",
      kind: opts.kind ?? "CODE",
      status: opts.status ?? "APPROVED",
      lastError: opts.lastError === undefined ? `${RETRY_PENDING_PREFIX} 1/2 vers 12:00 UTC après un échec passager : HTTP 502` : opts.lastError,
      claudeRunId: run.id,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
      ...(opts.decidedAt ? { decidedAt: opts.decidedAt } : {}),
    },
  });
  if (opts.updatedAt) await db.prisma.seoRecommendation.update({ where: { id: rec.id }, data: { updatedAt: opts.updatedAt } });
  return rec.id;
}

async function addRun(recId: string, o: { status: string; finishedAgo?: number; log?: string; kind?: string }): Promise<void> {
  const at = ago(o.finishedAgo ?? 0);
  await db.prisma.seoActionRun.create({
    data: {
      recommendationId: recId,
      kind: o.kind ?? "CODE",
      status: o.status,
      startedAt: at,
      finishedAt: o.status === "RUNNING" ? null : at,
      log: o.log ?? "",
    },
  });
}

const transient = (ts = "2026-11-18T11:00:00Z") => `${ts} ${TRANSIENT_LOG_PREFIX} (reprise automatique 1/2 prévue) : HTTP 502`;
const rec = (id: string) => db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } });
const fakeApply = () => vi.fn(async () => ({}) as never);

describe("retryTransientFailures", () => {
  it("relance après le délai (1 échec passager -> 10 min)", async () => {
    const id = await makeRec({});
    await addRun(id, { status: "FAILED", finishedAgo: 11 * MIN, log: transient() });
    const apply = fakeApply();
    expect(await reprise.retryTransientFailures({ now, apply })).toEqual({ retried: 1, abandoned: 0 });
    expect(apply).toHaveBeenCalledWith(id, { origin: "HUMAN" });
  });

  it("n'attend pas encore avant le délai", async () => {
    const id = await makeRec({});
    await addRun(id, { status: "FAILED", finishedAgo: 9 * MIN, log: transient() });
    const apply = fakeApply();
    expect(await reprise.retryTransientFailures({ now, apply })).toEqual({ retried: 0, abandoned: 0 });
    expect(apply).not.toHaveBeenCalled();
    expect((await rec(id)).status).toBe("APPROVED");
  });

  it("2 échecs passagers -> 45 min d'attente", async () => {
    const id = await makeRec({});
    await addRun(id, { status: "FAILED", finishedAgo: 2 * HOUR, log: transient() });
    await addRun(id, { status: "FAILED", finishedAgo: 44 * MIN, log: transient() });
    const apply = fakeApply();
    expect((await reprise.retryTransientFailures({ now, apply })).retried).toBe(0);
    await db.prisma.seoActionRun.updateMany({ where: { recommendationId: id, finishedAt: ago(44 * MIN) }, data: { finishedAt: ago(46 * MIN) } });
    expect((await reprise.retryTransientFailures({ now, apply })).retried).toBe(1);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  describe("origine AUTOPILOT", () => {
    const saved = process.env.MC_SEO_AUTONOMY_ENABLED;
    afterEach(() => {
      if (saved === undefined) delete process.env.MC_SEO_AUTONOMY_ENABLED;
      else process.env.MC_SEO_AUTONOMY_ENABLED = saved;
    });

    it("reprise lancée avec l'origine AUTOPILOT quand le run lié est automatique et l'autopilote en service", async () => {
      process.env.MC_SEO_AUTONOMY_ENABLED = "true";
      const id = await makeRec({ auto: true });
      await addRun(id, { status: "FAILED", finishedAgo: 20 * MIN, log: transient() });
      const apply = fakeApply();
      await reprise.retryTransientFailures({ now, apply });
      expect(apply).toHaveBeenCalledWith(id, { origin: "AUTOPILOT" });
    });

    it("autopilote hors service : la reprise d'origine autopilote ne part pas (reste APPROVED)", async () => {
      delete process.env.MC_SEO_AUTONOMY_ENABLED;
      const id = await makeRec({ auto: true });
      await addRun(id, { status: "FAILED", finishedAgo: 20 * MIN, log: transient() });
      const apply = fakeApply();
      expect(await reprise.retryTransientFailures({ now, apply })).toEqual({ retried: 0, abandoned: 0 });
      expect(apply).not.toHaveBeenCalled();
      expect((await rec(id)).status).toBe("APPROVED");
    });
  });

  it("un refus de plafond récent n'avance pas le délai de reprise mais espace les essais (30 min)", async () => {
    const id = await makeRec({});
    await addRun(id, { status: "FAILED", finishedAgo: 2 * HOUR, log: transient() });
    await addRun(id, { status: "CANCELLED", finishedAgo: 10 * MIN, log: "Non lancée : plafond" });
    const apply = fakeApply();
    expect((await reprise.retryTransientFailures({ now, apply })).retried).toBe(0);
    await db.prisma.seoActionRun.updateMany({ where: { recommendationId: id, status: "CANCELLED" }, data: { startedAt: ago(40 * MIN), finishedAt: ago(40 * MIN) } });
    expect((await reprise.retryTransientFailures({ now, apply })).retried).toBe(1);
  });

  it("de bout en bout : jamais plus de 3 runs (1 + 2 reprises), puis FAILED avec le détail", async () => {
    const retour = await import("./retour-run");
    const journal = await import("../journal");
    const store = await import("../store");
    const id = await makeRec({ status: "IN_PROGRESS", lastError: null });
    const first = await rec(id);
    let clock = now.getTime();
    // 1er run : échec passager rapporté par le relais.
    await db.prisma.claudeRun.update({ where: { id: first.claudeRunId! }, data: { status: "FAILED", error: "HTTP 502 Bad Gateway" } });
    await journal.startActionRun(id, "CODE", new Date(clock));
    await retour.onClaudeRunFinished(first.claudeRunId!, { now: () => new Date(clock) });
    expect((await rec(id)).status).toBe("APPROVED");

    // Chaque reprise : verrou IN_PROGRESS, nouveau run Claude, nouvel échec passager.
    const apply = vi.fn(async (recId: string) => {
      await store.moveRecommendation(recId, "IN_PROGRESS", {}, new Date(clock));
      const run = await db.prisma.claudeRun.create({ data: { projectId, repo: "acme/site", title: "SEO : test", status: "FAILED", error: "HTTP 502 Bad Gateway" } });
      await db.prisma.seoRecommendation.update({ where: { id: recId }, data: { claudeRunId: run.id } });
      await journal.startActionRun(recId, "CODE", new Date(clock));
      await retour.onClaudeRunFinished(run.id, { now: () => new Date(clock) });
      return {} as never;
    });
    for (let i = 0; i < 12; i++) {
      clock += 50 * MIN;
      await reprise.retryTransientFailures({ now: new Date(clock), apply });
    }
    expect(apply).toHaveBeenCalledTimes(MAX_AUTO_RETRIES);
    const final = await rec(id);
    expect(final.status).toBe("FAILED");
    expect(final.lastError).toContain("Échec passager persistant");
    expect(final.lastError).toContain("502");
    const failedRuns = await db.prisma.seoActionRun.findMany({ where: { recommendationId: id, kind: "CODE", status: "FAILED" } });
    expect(failedRuns).toHaveLength(MAX_AUTO_RETRIES + 1);
  });

  it("abandonne après 6 h depuis le dernier échec passager, même si un refus de plafond est récent", async () => {
    const id = await makeRec({});
    await addRun(id, { status: "FAILED", finishedAgo: 6 * HOUR + MIN, log: transient() });
    await addRun(id, { status: "CANCELLED", finishedAgo: 5 * MIN, log: "Non lancée : plafond" });
    const apply = fakeApply();
    expect(await reprise.retryTransientFailures({ now, apply })).toEqual({ retried: 0, abandoned: 1 });
    expect(apply).not.toHaveBeenCalled();
    const r = await rec(id);
    expect(r.status).toBe("FAILED");
    expect(r.lastError).toContain("Reprise automatique abandonnée : elle n'a pas pu partir en 6 h");
    expect(r.lastError).toContain("HTTP 502");
  });

  it("plus de reprises que le plafond : FAILED par sécurité", async () => {
    const id = await makeRec({});
    for (const h of [3, 2, 1]) await addRun(id, { status: "FAILED", finishedAgo: h * HOUR, log: transient() });
    const apply = fakeApply();
    expect((await reprise.retryTransientFailures({ now, apply })).abandoned).toBe(1);
    expect((await rec(id)).status).toBe("FAILED");
    expect(apply).not.toHaveBeenCalled();
  });

  it("ignore une APPROVED sans marqueur de reprise", async () => {
    const id = await makeRec({ lastError: null });
    await addRun(id, { status: "FAILED", finishedAgo: HOUR, log: transient() });
    const apply = fakeApply();
    expect(await reprise.retryTransientFailures({ now, apply })).toEqual({ retried: 0, abandoned: 0 });
    expect(apply).not.toHaveBeenCalled();
  });

  it("ignore une recommandation dont une exécution est en cours", async () => {
    const id = await makeRec({});
    await addRun(id, { status: "FAILED", finishedAgo: HOUR, log: transient() });
    await addRun(id, { status: "RUNNING", finishedAgo: 5 * MIN });
    const apply = fakeApply();
    expect(await reprise.retryTransientFailures({ now, apply })).toEqual({ retried: 0, abandoned: 0 });
    expect(apply).not.toHaveBeenCalled();
  });

  it("une erreur de apply n'interrompt pas la boucle", async () => {
    const a = await makeRec({});
    await addRun(a, { status: "FAILED", finishedAgo: HOUR, log: transient() });
    const b = await makeRec({});
    await addRun(b, { status: "FAILED", finishedAgo: HOUR, log: transient() });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const apply = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue({});
    const res = await reprise.retryTransientFailures({ now, apply });
    expect(apply).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ retried: 1, abandoned: 0 });
    spy.mockRestore();
  });
});

describe("releaseStaleManualActions", () => {
  const log = "Remise à examiner : cette action « à faire à la main » était restée en cours depuis plus de 14 jours. Elle ne compte plus comme en cours ; relancez la marche à suivre quand vous voulez la faire.";

  /** Action manuelle en cours dont la marche à suivre a été préparée il y a `days` jours. */
  async function stuckManual(days: number): Promise<string> {
    const id = await makeRec({ kind: "EXTERNAL_MANUAL", status: "IN_PROGRESS", lastError: null, createdAt: ago((days + 1) * DAY), decidedAt: ago(days * DAY) });
    await addRun(id, { status: "SUCCEEDED", kind: "EXTERNAL_MANUAL", finishedAgo: days * DAY });
    return id;
  }

  it("remet à examiner une action manuelle en cours depuis 15 jours et journalise une exécution annulée", async () => {
    const id = await stuckManual(15);
    expect(await reprise.releaseStaleManualActions({ now })).toEqual({ released: 1 });
    expect(await rec(id)).toMatchObject({ status: "PROPOSED", lastError: null });
    const runs = await db.prisma.seoActionRun.findMany({ where: { recommendationId: id, status: "CANCELLED" } });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ kind: "EXTERNAL_MANUAL" });
    expect(runs[0].log).toContain(log);
  });

  it("l'ancienneté ne dépend pas de updatedAt : un passage du superviseur juste avant ne retarde pas la remise", async () => {
    const id = await stuckManual(15);
    const row = await rec(id);
    // Simule upsertRecommendation : seenCount et lastSeenAt avancent, updatedAt est rafraîchi par le passage horaire.
    await db.prisma.seoRecommendation.update({ where: { siteId_fingerprint: { siteId: row.siteId, fingerprint: row.fingerprint } }, data: { seenCount: { increment: 1 }, lastSeenAt: now } });
    expect((await rec(id)).updatedAt.getTime()).toBeGreaterThan(ago(DAY).getTime());
    expect(await reprise.releaseStaleManualActions({ now })).toEqual({ released: 1 });
    expect((await rec(id)).status).toBe("PROPOSED");
  });

  it("laisse une action manuelle dont la dernière exécution date de 3 jours, même si sa décision est ancienne", async () => {
    const id = await makeRec({ kind: "EXTERNAL_MANUAL", status: "IN_PROGRESS", lastError: null, createdAt: ago(40 * DAY), decidedAt: ago(30 * DAY) });
    await addRun(id, { status: "SUCCEEDED", kind: "EXTERNAL_MANUAL", finishedAgo: 3 * DAY });
    expect(await reprise.releaseStaleManualActions({ now })).toEqual({ released: 0 });
    expect((await rec(id)).status).toBe("IN_PROGRESS");
  });

  it("laisse une recommandation CODE ancienne en cours", async () => {
    const id = await makeRec({ kind: "CODE", status: "IN_PROGRESS", lastError: null, createdAt: ago(21 * DAY), decidedAt: ago(20 * DAY) });
    expect(await reprise.releaseStaleManualActions({ now })).toEqual({ released: 0 });
    expect((await rec(id)).status).toBe("IN_PROGRESS");
  });

  it("laisse une action manuelle dont une exécution est en cours", async () => {
    const id = await stuckManual(15);
    await addRun(id, { status: "RUNNING", kind: "EXTERNAL_MANUAL", finishedAgo: DAY });
    expect(await reprise.releaseStaleManualActions({ now })).toEqual({ released: 0 });
    expect((await rec(id)).status).toBe("IN_PROGRESS");
  });
});

describe("closeStaleExecutions : reprises et remises à examiner", () => {
  it("retry:false n'appelle pas apply, mais libère toujours les actions manuelles", async () => {
    const a = await makeRec({});
    await addRun(a, { status: "FAILED", finishedAgo: HOUR, log: transient() });
    const m = await makeRec({ kind: "EXTERNAL_MANUAL", status: "IN_PROGRESS", lastError: null, createdAt: ago(16 * DAY), decidedAt: ago(15 * DAY) });
    const apply = fakeApply();
    expect(await reprise.closeStaleExecutions({ now, retry: false, apply })).toEqual({ closed: 0, retried: 0, released: 1 });
    expect(apply).not.toHaveBeenCalled();
    expect((await rec(m)).status).toBe("PROPOSED");
  });

  it("retry:true relance et compte", async () => {
    const a = await makeRec({});
    await addRun(a, { status: "FAILED", finishedAgo: HOUR, log: transient() });
    const apply = fakeApply();
    expect(await reprise.closeStaleExecutions({ now, retry: true, apply })).toEqual({ closed: 0, retried: 1, released: 0 });
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
