import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedLinks, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";

/**
 * Suppression d'un site pendant une réévaluation demandée : vraie base SQLite temporaire, moteur de réévaluation simulé
 * (aucun appel réseau). Attendu : aucune exception, au plus une ligne de journal sans secret, rien de résiduel en base.
 */
const reevaluateAudit = vi.hoisted(() => vi.fn<(auditId: string) => Promise<void>>(async () => undefined));
vi.mock("./checks-run", () => ({ reevaluateAudit, finalizeAudit: vi.fn() }));

let t: TestDb;
let tick: typeof import("./checks-logic-recalc-tick");
let sites: typeof import("@/lib/seo/sites");

beforeAll(async () => {
  t = await openTestDb("mc-site-delete-reeval-");
  tick = await import("./checks-logic-recalc-tick");
  sites = await import("@/lib/seo/sites");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
  unhandled.push(reason);
};

beforeEach(async () => {
  await resetAuditTables(t);
  reevaluateAudit.mockReset().mockResolvedValue(undefined);
  tick.resetReevaluationFailures();
  unhandled.length = 0;
  process.on("unhandledRejection", onUnhandled);
});
afterEach(() => {
  process.off("unhandledRejection", onUnhandled);
  vi.restoreAllMocks();
});

const REQUESTED = new Date(Date.UTC(2026, 9, 21, 12, 0, 0));

/** Site + audit SUCCESS (réévaluation demandée) + 3 pages + liens + problèmes. */
async function seedScenario() {
  const site = await seedSite(t);
  const audit = await seedAudit(t, site.id, { status: "SUCCESS", finishedAt: new Date(), reevaluateRequestedAt: REQUESTED });
  const ids = await seedPages(t, audit.id, [{}, {}, {}]);
  const [p0, p1] = [...ids.values()];
  await seedLinks(t, audit.id, ids, [{ fromUrl: "https://exemple.com/p0", toPageUrl: "https://exemple.com/p1" }]);
  await t.db.prisma.auditIssue.createMany({
    data: [
      { auditId: audit.id, checkId: "a", pageId: p0, severity: "ERROR" },
      { auditId: audit.id, checkId: "b", pageId: p1, severity: "WARNING" },
      { auditId: audit.id, checkId: "c", pageId: null, severity: "NOTICE" },
    ],
  });
  return { site, audit };
}

async function expectNothingLeft(siteId: string, auditId: string) {
  const p = t.db.prisma;
  expect(await p.site.count({ where: { id: siteId } })).toBe(0);
  expect(await p.siteAudit.count()).toBe(0);
  expect(await p.siteAudit.count({ where: { OR: [{ id: auditId }, { siteId }] } })).toBe(0);
  expect(await p.auditPage.count()).toBe(0);
  expect(await p.auditIssue.count()).toBe(0);
  expect(await p.auditLink.count()).toBe(0);
}

function spyLogs() {
  return {
    warn: vi.spyOn(console, "warn").mockImplementation(() => undefined),
    error: vi.spyOn(console, "error").mockImplementation(() => undefined),
    log: vi.spyOn(console, "log").mockImplementation(() => undefined),
    info: vi.spyOn(console, "info").mockImplementation(() => undefined),
  };
}
const total = (s: ReturnType<typeof spyLogs>) => s.warn.mock.calls.length + s.error.mock.calls.length + s.log.mock.calls.length + s.info.mock.calls.length;
const allLines = (s: ReturnType<typeof spyLogs>) => [s.warn, s.error, s.log, s.info].flatMap((m) => m.mock.calls.map((c) => String(c.join(" "))));
const flush = () => new Promise<void>((r) => setTimeout(r, 20));

describe("suppression d'un site avec réévaluation demandée", () => {
  it("deleteSite puis tick : aucune exception, au plus une ligne de journal, rien de résiduel, second tick muet", async () => {
    const logs = spyLogs();
    const { site, audit } = await seedScenario();
    await sites.deleteSite(site.id, { pauseMs: 0 });

    await expect(tick.runReevaluationTick()).resolves.toBe(0);
    await flush();
    expect(unhandled).toEqual([]);
    expect(reevaluateAudit).not.toHaveBeenCalled();
    expect(total(logs)).toBeLessThanOrEqual(1);
    await expectNothingLeft(site.id, audit.id);

    // Second tick : rien à faire.
    logs.warn.mockClear();
    logs.error.mockClear();
    await expect(tick.runReevaluationTick()).resolves.toBe(0);
    expect(total(logs)).toBe(0);
    expect(reevaluateAudit).not.toHaveBeenCalled();
  });

  it("course : le site est supprimé pendant le calcul (le moteur répond normalement) : aucune ligne, rien de résiduel", async () => {
    const logs = spyLogs();
    const { site, audit } = await seedScenario();
    reevaluateAudit.mockImplementationOnce(async () => {
      await sites.deleteSite(site.id, { pauseMs: 0 });
    });

    await expect(tick.runReevaluationTick()).resolves.toBe(1);
    await flush();
    expect(unhandled).toEqual([]);
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
    expect(total(logs)).toBeLessThanOrEqual(1);
    await expectNothingLeft(site.id, audit.id);

    logs.warn.mockClear();
    logs.error.mockClear();
    await expect(tick.runReevaluationTick()).resolves.toBe(0);
    expect(total(logs)).toBe(0);
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
  });

  it("course : suppression puis erreur « audit introuvable » du moteur : UNE seule ligne sans secret, rien de résiduel, second tick muet", async () => {
    const logs = spyLogs();
    const { site, audit } = await seedScenario();
    reevaluateAudit.mockImplementationOnce(async () => {
      await sites.deleteSite(site.id, { pauseMs: 0 });
      throw new Error("Audit introuvable : /secret/base.db SQLITE");
    });

    await expect(tick.runReevaluationTick()).resolves.toBe(1);
    await flush();
    expect(unhandled).toEqual([]);
    expect(total(logs)).toBe(1);
    const [line] = allLines(logs);
    expect(line).not.toMatch(/SQLITE|secret|base\.db|pile|at /);
    await expectNothingLeft(site.id, audit.id);

    logs.warn.mockClear();
    logs.error.mockClear();
    await expect(tick.runReevaluationTick()).resolves.toBe(0);
    expect(total(logs)).toBe(0);
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
  });

  it("course : erreur Prisma « enregistrement introuvable » (P2025) : UNE seule ligne, pas de nouvelle tentative, rien de résiduel", async () => {
    const logs = spyLogs();
    const { site, audit } = await seedScenario();
    reevaluateAudit.mockImplementationOnce(async () => {
      await sites.deleteSite(site.id, { pauseMs: 0 });
      const e = new Error("An operation failed because it depends on one or more records that were required but not found. Record to update not found.");
      e.name = "PrismaClientKnownRequestError";
      throw e;
    });

    await expect(tick.runReevaluationTick()).resolves.toBe(1);
    await flush();
    expect(unhandled).toEqual([]);
    expect(total(logs)).toBe(1);
    expect(allLines(logs)[0]).not.toMatch(/Record to update|depends on|SQLITE/);
    await expectNothingLeft(site.id, audit.id);

    logs.warn.mockClear();
    logs.error.mockClear();
    await expect(tick.runReevaluationTick()).resolves.toBe(0);
    expect(total(logs)).toBe(0);
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
  });
});
