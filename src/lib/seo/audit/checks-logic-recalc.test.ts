import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Coalescence, état et journalisation de la réévaluation en tâche de fond (checks-run et compare simulés). */

type Deferred = { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void };
const defer = (): Deferred => {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const reevaluateAudit = vi.hoisted(() => vi.fn<(auditId: string) => Promise<void>>());
const invalidateNewIssueCounts = vi.hoisted(() => vi.fn<(auditId: string) => void>());
vi.mock("./checks-run", () => ({ reevaluateAudit, finalizeAudit: vi.fn() }));
vi.mock("./compare", () => ({ invalidateNewIssueCounts }));
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { isRecalculating, scheduleReevaluation, waitForRecalculations } from "./checks-logic-recalc";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  reevaluateAudit.mockReset();
  invalidateNewIssueCounts.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("scheduleReevaluation", () => {
  it("coalesce : 5 demandes pendant un calcul = 2 exécutions au total", async () => {
    const calls: Deferred[] = [];
    reevaluateAudit.mockImplementation(() => {
      const d = defer();
      calls.push(d);
      return d.promise;
    });
    scheduleReevaluation("a1");
    await tick();
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) scheduleReevaluation("a1");
    await tick();
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
    calls[0].resolve();
    await tick();
    expect(reevaluateAudit).toHaveBeenCalledTimes(2);
    expect(isRecalculating("a1")).toBe(true);
    calls[1].resolve();
    await waitForRecalculations();
    expect(reevaluateAudit).toHaveBeenCalledTimes(2);
    expect(isRecalculating("a1")).toBe(false);
    expect(invalidateNewIssueCounts).toHaveBeenCalledTimes(2);
    expect(invalidateNewIssueCounts).toHaveBeenCalledWith("a1");
  });

  it("isRecalculating : faux au repos, vrai pendant le calcul, faux ensuite", async () => {
    const d = defer();
    reevaluateAudit.mockReturnValue(d.promise);
    expect(isRecalculating("a2")).toBe(false);
    scheduleReevaluation("a2");
    expect(isRecalculating("a2")).toBe(true);
    d.resolve();
    await waitForRecalculations();
    expect(isRecalculating("a2")).toBe(false);
  });

  it("les audits sont indépendants", async () => {
    const calls: Record<string, Deferred[]> = { x: [], y: [] };
    reevaluateAudit.mockImplementation((id) => {
      const d = defer();
      calls[id].push(d);
      return d.promise;
    });
    scheduleReevaluation("x");
    scheduleReevaluation("y");
    scheduleReevaluation("x");
    await tick();
    expect(calls.x).toHaveLength(1);
    expect(calls.y).toHaveLength(1);
    calls.y[0].resolve();
    await tick();
    expect(isRecalculating("y")).toBe(false);
    expect(isRecalculating("x")).toBe(true);
    calls.x[0].resolve();
    await tick();
    expect(calls.x).toHaveLength(2);
    calls.x[1].resolve();
    await waitForRecalculations();
    expect(calls.y).toHaveLength(1);
  });

  it("journalise l'erreur sans fuite, nettoie l'état et relance quand même le recalcul à refaire", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rejections: unknown[] = [];
    const onRejection = (r: unknown) => rejections.push(r);
    process.on("unhandledRejection", onRejection);
    const first = defer();
    reevaluateAudit.mockImplementationOnce(() => first.promise).mockResolvedValueOnce(undefined);
    scheduleReevaluation("bad");
    scheduleReevaluation("bad");
    const secret = new Error("SQLITE_ERROR: no such table C:\\secret\\base.db\n    at pile (fichier.ts:1)");
    secret.name = "PrismaClientKnownRequestError";
    first.reject(secret);
    await waitForRecalculations();
    await tick();
    process.off("unhandledRejection", onRejection);
    expect(rejections).toEqual([]);
    expect(reevaluateAudit).toHaveBeenCalledTimes(2);
    expect(isRecalculating("bad")).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0]?.join(" "));
    expect(line).toContain("bad");
    expect(line).toContain("PrismaClientKnownRequestError");
    expect(line).not.toMatch(/SQLITE|secret|base\.db|pile|\n/);
    expect(invalidateNewIssueCounts).toHaveBeenCalledTimes(2);
  });

  it("n'écrit jamais le texte brut d'une erreur qui n'est pas une Error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    reevaluateAudit.mockRejectedValueOnce("texte brut /etc/passwd");
    scheduleReevaluation("raw");
    await waitForRecalculations();
    expect(String(spy.mock.calls[0]?.join(" "))).not.toContain("passwd");
  });
});
