import { describe, expect, it } from "vitest";
import { OriginalityHttpError } from "./errors";
import { acquireDocumentLock, isDocumentLocked, withDocumentLock } from "./lock";

describe("verrou d'originalité", () => {
  it("un seul de deux appels simultanés passe, l'autre reçoit 409", async () => {
    const results = await Promise.allSettled([
      withDocumentLock("d1", async () => {
        await Promise.resolve();
        return "ok";
      }),
      withDocumentLock("d1", async () => "bis"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected?.reason).toBeInstanceOf(OriginalityHttpError);
    expect(rejected?.reason).toMatchObject({ status: 409, code: "run_running" });
    expect(isDocumentLocked("d1")).toBe(false);
  });

  it("des documents différents sont indépendants", () => {
    const a = acquireDocumentLock("a");
    const b = acquireDocumentLock("b");
    expect(isDocumentLocked("a")).toBe(true);
    expect(isDocumentLocked("b")).toBe(true);
    a();
    expect(isDocumentLocked("a")).toBe(false);
    expect(isDocumentLocked("b")).toBe(true);
    b();
  });

  it("libère après une erreur", async () => {
    await expect(
      withDocumentLock("e", async () => {
        throw new Error("boum");
      }),
    ).rejects.toThrow("boum");
    expect(isDocumentLocked("e")).toBe(false);
    await expect(withDocumentLock("e", async () => 1)).resolves.toBe(1);
  });

  it("une double libération est sans effet sur un verrou repris", () => {
    const first = acquireDocumentLock("x");
    first();
    const second = acquireDocumentLock("x");
    first(); // ne doit pas libérer le verrou du second
    expect(isDocumentLocked("x")).toBe(true);
    second();
    expect(isDocumentLocked("x")).toBe(false);
  });
});
