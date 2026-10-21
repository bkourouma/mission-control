import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedSite, type TestDb } from "./checks-logic-dbkit";

/** requestReevaluation contre une VRAIE base SQLite temporaire (checks-run simulé). */
const reevaluateAudit = vi.hoisted(() => vi.fn<(auditId: string) => Promise<void>>(async () => undefined));
vi.mock("./checks-run", () => ({ reevaluateAudit, finalizeAudit: vi.fn() }));

let t: TestDb;
let rc: typeof import("./checks-logic-recalc");

beforeAll(async () => {
  t = await openTestDb("mc-recalc-");
  rc = await import("./checks-logic-recalc");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  reevaluateAudit.mockClear();
});

const DAY = 86_400_000;

describe("requestReevaluation", () => {
  it("sans audit : rien n'est lancé", async () => {
    const site = await seedSite(t);
    expect(await rc.requestReevaluation(site.id)).toEqual({ auditId: null, recalculating: false });
    await rc.waitForRecalculations();
    expect(reevaluateAudit).not.toHaveBeenCalled();
  });

  it("audit purgé ou non terminé : rien n'est lancé", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, { status: "RUNNING" });
    await seedAudit(t, site.id, { status: "FAILED" });
    await seedAudit(t, site.id, { status: "SUCCESS", detailsPurgedAt: new Date() });
    expect(await rc.requestReevaluation(site.id)).toEqual({ auditId: null, recalculating: false });
    await rc.waitForRecalculations();
    expect(reevaluateAudit).not.toHaveBeenCalled();
  });

  it("audit lisible : répond tout de suite et réévalue le dernier SUCCESS non purgé en tâche de fond", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(Date.now() - 5 * DAY) });
    const last = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(Date.now() - 2 * DAY) });
    await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(Date.now() - DAY), detailsPurgedAt: new Date() });
    let release!: () => void;
    reevaluateAudit.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    expect(await rc.requestReevaluation(site.id)).toEqual({ auditId: last.id, recalculating: true });
    expect(rc.isRecalculating(last.id)).toBe(true);
    release();
    await rc.waitForRecalculations();
    expect(rc.isRecalculating(last.id)).toBe(false);
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
    expect(reevaluateAudit).toHaveBeenCalledWith(last.id);
  });
});
