import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedSite, type TestDb } from "./checks-logic-dbkit";

/** requestReevaluation contre une VRAIE base SQLite temporaire : la demande est une colonne, aucun calcul. */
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
const requestedAt = async (id: string) => (await t.db.prisma.siteAudit.findUniqueOrThrow({ where: { id }, select: { reevaluateRequestedAt: true } })).reevaluateRequestedAt;

describe("requestReevaluation", () => {
  it("sans audit : rien n'est posé", async () => {
    const site = await seedSite(t);
    expect(await rc.requestReevaluation(site.id)).toEqual({ auditId: null, recalculating: false });
    expect(reevaluateAudit).not.toHaveBeenCalled();
  });

  it("audit purgé ou non terminé : ignoré, aucune colonne posée", async () => {
    const site = await seedSite(t);
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    const failed = await seedAudit(t, site.id, { status: "FAILED" });
    const purged = await seedAudit(t, site.id, { status: "SUCCESS", detailsPurgedAt: new Date() });
    expect(await rc.requestReevaluation(site.id)).toEqual({ auditId: null, recalculating: false });
    for (const a of [running, failed, purged]) expect(await requestedAt(a.id)).toBeNull();
  });

  it("pose la date sur le dernier SUCCESS non purgé seulement, sans calculer", async () => {
    const site = await seedSite(t);
    const old = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(Date.now() - 5 * DAY) });
    const last = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(Date.now() - 2 * DAY) });
    const purged = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(Date.now() - DAY), detailsPurgedAt: new Date() });
    const before = Date.now();
    expect(await rc.requestReevaluation(site.id)).toEqual({ auditId: last.id, recalculating: true });
    const at = await requestedAt(last.id);
    expect(at).not.toBeNull();
    expect(at!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(await requestedAt(old.id)).toBeNull();
    expect(await requestedAt(purged.id)).toBeNull();
    expect(reevaluateAudit).not.toHaveBeenCalled();
  });

  it("appelée deux fois : la date est mise à jour", async () => {
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS" });
    await rc.requestReevaluation(site.id);
    const first = await requestedAt(a.id);
    await new Promise((r) => setTimeout(r, 10));
    await rc.requestReevaluation(site.id);
    const second = await requestedAt(a.id);
    expect(second!.getTime()).toBeGreaterThan(first!.getTime());
  });
});
