import { describe, expect, it } from "vitest";
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/seo/audit/types-settings";
import { FIXTURE_RUN_QUEUED, FIXTURE_RUN_RUNNING, FIXTURE_RUN_SUCCESS } from "./fixtures-settings";
import { activeRun, isRunActive, toRunProgressView } from "./runs-logic";

describe("isRunActive", () => {
  it("vrai seulement en file ou en cours", () => {
    expect(isRunActive("QUEUED")).toBe(true);
    expect(isRunActive("RUNNING")).toBe(true);
    for (const s of ["SUCCESS", "FAILED", "CANCELED"] as const) expect(isRunActive(s)).toBe(false);
  });
});

describe("toRunProgressView", () => {
  it("convertit un audit en cours", () => {
    expect(toRunProgressView(FIXTURE_RUN_RUNNING)).toEqual({
      auditId: "run-r",
      status: "RUNNING",
      trigger: "SCHEDULED",
      queuedAt: "2026-10-21T02:00:00.000Z",
      startedAt: "2026-10-21T02:01:00.000Z",
      pagesCrawled: 84,
      pagesDiscovered: 200,
      maxPages: 3000,
    });
  });

  it("retombe sur la valeur par défaut sans plafond connu", () => {
    const v = toRunProgressView({ ...FIXTURE_RUN_QUEUED, progress: { ...FIXTURE_RUN_QUEUED.progress, maxPages: null } });
    expect(v?.status).toBe("QUEUED");
    expect(v?.maxPages).toBe(DEFAULT_AUDIT_SETTINGS.maxPages);
  });

  it("renvoie null pour un audit terminé", () => {
    expect(toRunProgressView(FIXTURE_RUN_SUCCESS)).toBeNull();
    expect(toRunProgressView({ ...FIXTURE_RUN_SUCCESS, status: "FAILED" })).toBeNull();
    expect(toRunProgressView({ ...FIXTURE_RUN_SUCCESS, status: "CANCELED" })).toBeNull();
  });
});

describe("activeRun", () => {
  it("choisit l'audit actif le plus récent", () => {
    expect(activeRun([FIXTURE_RUN_SUCCESS, FIXTURE_RUN_QUEUED, FIXTURE_RUN_RUNNING])?.id).toBe("run-r");
    expect(activeRun([FIXTURE_RUN_QUEUED, FIXTURE_RUN_SUCCESS])?.id).toBe("run-q");
  });
  it("renvoie undefined sans audit actif", () => {
    expect(activeRun([])).toBeUndefined();
    expect(activeRun([FIXTURE_RUN_SUCCESS])).toBeUndefined();
  });
});

