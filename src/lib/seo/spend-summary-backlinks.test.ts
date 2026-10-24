import { describe, expect, it } from "vitest";
import { serviceLabel } from "./spend-summary-core";

describe("libellé du service de dépense Backlinks", () => {
  it("le service « backlinks » a son nom français, jamais le libellé générique", () => {
    expect(serviceLabel("backlinks")).toBe("Backlinks et autorité de domaine");
  });
});
