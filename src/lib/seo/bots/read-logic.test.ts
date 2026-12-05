import { describe, expect, it } from "vitest";
import { completedRange, GROUPED_PAGES_LABEL, isGroupedPath } from "./read-logic";

describe("période des passages de robots", () => {
  it("s'arrête à hier (UTC) : le jour en cours, incomplet, n'est pas inclus", () => {
    // Samedi 5 décembre 2026, 10 h UTC.
    const r = completedRange(new Date("2026-12-05T10:00:00Z"), 7);
    expect(r.to).toBe("2026-12-04");
    expect(r.from).toBe("2026-11-28");
  });
  it("garde le nombre de jours demandé et suit le jour UTC, pas le jour local", () => {
    const r = completedRange(new Date("2026-12-05T00:00:01Z"), 28);
    expect(r.to).toBe("2026-12-04");
    expect(r.from).toBe("2026-11-07");
    expect(completedRange(new Date("2026-12-04T23:59:59Z"), 7).to).toBe("2026-12-03");
  });
});

describe("regroupement « autres pages »", () => {
  it("reconnaît le chemin réservé, pas une vraie page", () => {
    expect(isGroupedPath("(autres pages)")).toBe(true);
    expect(isGroupedPath("/autres-pages")).toBe(false);
    expect(GROUPED_PAGES_LABEL).toContain("regroupées");
  });
});
