import { beforeEach, describe, expect, it, vi } from "vitest";

/** requestReevaluation : une simple écriture en base, sans calcul et sans charger le moteur (checks-run). */

const findFirst = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const checksRunLoaded = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { siteAudit: { findFirst, update } } }));
vi.mock("./checks-run", () => {
  checksRunLoaded();
  return { reevaluateAudit: vi.fn(), finalizeAudit: vi.fn() };
});

import { requestReevaluation } from "./checks-logic-recalc";

beforeEach(() => {
  findFirst.mockReset();
  update.mockReset();
});

describe("requestReevaluation (module du processus web)", () => {
  it("ne charge jamais le moteur de contrôles", () => {
    expect(checksRunLoaded).not.toHaveBeenCalled();
  });

  it("sans audit lisible : rien n'est écrit", async () => {
    findFirst.mockResolvedValue(null);
    expect(await requestReevaluation("s1")).toEqual({ auditId: null, recalculating: false });
    expect(update).not.toHaveBeenCalled();
  });

  it("cherche le dernier SUCCESS non purgé puis pose la date de demande, et répond sans rien calculer", async () => {
    findFirst.mockResolvedValue({ id: "a9" });
    update.mockResolvedValue({});
    const before = Date.now();
    expect(await requestReevaluation("s1")).toEqual({ auditId: "a9", recalculating: true });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { siteId: "s1", status: "SUCCESS", detailsPurgedAt: null } }));
    expect(update).toHaveBeenCalledTimes(1);
    const arg = update.mock.calls[0][0] as { where: { id: string }; data: { reevaluateRequestedAt: Date } };
    expect(arg.where).toEqual({ id: "a9" });
    expect(arg.data.reevaluateRequestedAt).toBeInstanceOf(Date);
    expect(arg.data.reevaluateRequestedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(checksRunLoaded).not.toHaveBeenCalled();
  });
});
