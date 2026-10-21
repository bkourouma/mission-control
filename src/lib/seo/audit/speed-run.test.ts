import { describe, expect, it } from "vitest";
import { runSpeedMeasures } from "./speed-run";

describe("runSpeedMeasures (bouchon)", () => {
  it("résout sans effet, avec ou sans l'option auditId", async () => {
    await expect(runSpeedMeasures("site-1")).resolves.toBeUndefined();
    await expect(runSpeedMeasures("site-1", { auditId: "audit-1" })).resolves.toBeUndefined();
  });
});
