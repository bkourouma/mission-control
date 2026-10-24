import { describe, expect, it } from "vitest";
import { PageScanHttpError } from "./errors";
import { acquireSiteScanLock, activeScanIds, isScanActive, isSiteScanLocked, registerActiveScan, requestScanCancel } from "./lock";

describe("verrou des analyses de pages", () => {
  it("un seul de deux essais simultanés passe, l'autre reçoit 409 scan_running", () => {
    const release = acquireSiteScanLock("s1");
    expect(isSiteScanLocked("s1")).toBe(true);
    try {
      acquireSiteScanLock("s1");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PageScanHttpError);
      expect(err).toMatchObject({ status: 409, code: "scan_running" });
    }
    release();
    expect(isSiteScanLocked("s1")).toBe(false);
  });

  it("des sites différents sont indépendants et la libération est idempotente", () => {
    const a = acquireSiteScanLock("a");
    const b = acquireSiteScanLock("b");
    a();
    a();
    expect(isSiteScanLocked("a")).toBe(false);
    expect(isSiteScanLocked("b")).toBe(true);
    const a2 = acquireSiteScanLock("a");
    a(); // l'ancienne libération ne doit pas défaire le nouveau verrou
    expect(isSiteScanLocked("a")).toBe(true);
    a2();
    b();
  });

  it("le registre des analyses actives porte le drapeau d'annulation", () => {
    const handle = registerActiveScan("scan-1", "s9");
    expect(isScanActive("scan-1")).toBe(true);
    expect(activeScanIds("s9")).toEqual(["scan-1"]);
    expect(activeScanIds("autre")).toEqual([]);
    expect(handle.isCanceled()).toBe(false);
    expect(requestScanCancel("scan-1")).toBe(true);
    expect(handle.isCanceled()).toBe(true);
    handle.release();
    handle.release();
    expect(isScanActive("scan-1")).toBe(false);
    expect(requestScanCancel("scan-1")).toBe(false);
  });
});
