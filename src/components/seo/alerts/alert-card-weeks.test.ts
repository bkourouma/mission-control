import { describe, expect, it } from "vitest";
import { readableWeeks } from "./alerts-logic";

describe("anciens récapitulatifs : date de semaine en français", () => {
  it("convertit à l'affichage, sans toucher au reste", () => {
    const out = readableWeeks("Récapitulatif de la semaine du 2026-12-21 : 3 gains");
    expect(out).not.toContain("2026-12-21");
    expect(out).toContain("21");
    expect(out).toMatch(/^Récapitulatif de la semaine du .+ : 3 gains$/);
    expect(readableWeeks("Page /a-2026-12-21")).toBe("Page /a-2026-12-21");
  });
});
