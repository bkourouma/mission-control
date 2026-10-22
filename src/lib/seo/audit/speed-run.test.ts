import { beforeEach, describe, expect, it, vi } from "vitest";

/** Série simulée : appels enregistrés à la main, comportement remplaçable (fonction ordinaire). */
const state = vi.hoisted(() => ({
  calls: [] as unknown[][],
  impl: (async () => ({})) as (...args: unknown[]) => Promise<unknown>,
}));
vi.mock("../speed/measure", () => ({
  runSpeedSeries: (...args: unknown[]) => {
    state.calls.push(args);
    return state.impl(...args);
  },
}));

import { runSpeedMeasures } from "./speed-run";

describe("runSpeedMeasures", () => {
  beforeEach(() => {
    state.calls.length = 0;
    state.impl = async () => ({});
  });

  it("délègue à la série de mesures avec l'auditId", async () => {
    await expect(runSpeedMeasures("site-1", { auditId: "audit-1" })).resolves.toBeUndefined();
    await expect(runSpeedMeasures("site-1")).resolves.toBeUndefined();
    expect(state.calls).toEqual([
      ["site-1", { auditId: "audit-1" }],
      ["site-1", { auditId: undefined }],
    ]);
  });

  it("ne lève jamais, même si la série échoue", async () => {
    state.impl = async () => {
      throw new Error("boum");
    };
    await expect(runSpeedMeasures("site-1")).resolves.toBeUndefined();
    expect(state.calls).toHaveLength(1);
  });
});
