import { describe, expect, it } from "vitest";
import { inventoryKeyword } from "./links";

describe("inventoryKeyword", () => {
  it("première requête à portée de main", () => {
    expect(inventoryKeyword({ signals: { strikingQueries: ["riz", "sauce"], cannibalQueries: [], preferredFor: [] } })).toBe("riz");
  });
  it("aucune requête", () => {
    expect(inventoryKeyword({ signals: { strikingQueries: [], cannibalQueries: ["x"], preferredFor: [] } })).toBeNull();
  });
});
