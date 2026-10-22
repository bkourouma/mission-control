import { describe, expect, it } from "vitest";
import { weeksMarkerRange } from "./markers-range";

describe("weeksMarkerRange", () => {
  it("rend null sans semaine", () => {
    expect(weeksMarkerRange([])).toBeNull();
  });
  it("prend la première et la dernière semaine, même désordonnées", () => {
    expect(weeksMarkerRange([{ week: "2026-09-14" }, { week: "2026-09-07" }, { week: "2026-09-21" }])).toEqual({ from: "2026-09-07", to: "2026-09-21" });
  });
  it("une seule semaine : fenêtre d'un point", () => {
    expect(weeksMarkerRange([{ week: "2026-09-07" }])).toEqual({ from: "2026-09-07", to: "2026-09-07" });
  });
});
