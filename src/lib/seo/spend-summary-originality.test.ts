import { describe, expect, it } from "vitest";
import { ORIGINALITY_SERVICE } from "./originality/types";
import { serviceLabel } from "./spend-summary-core";

describe("libellé du service de dépense Originalité", () => {
  it("le service « originality_serp » a son nom français, jamais le libellé générique", () => {
    expect(serviceLabel(ORIGINALITY_SERVICE)).toBe("Originalité (lecture SERP)");
  });
});
