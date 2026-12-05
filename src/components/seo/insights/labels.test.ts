import { describe, expect, it } from "vitest";
import { EMPTY_TEXT } from "@/lib/seo/insights/rules";
import { INSIGHTS_EMPTY_TEXT, INSIGHTS_ERROR_TEXT, SEVERITY_BADGE_CLASS, SEVERITY_LABEL } from "./labels";

describe("libellés des points d'attention", () => {
  it("chaque gravité a un texte et un style", () => {
    for (const s of ["critical", "warning", "info"] as const) {
      expect(SEVERITY_LABEL[s].length).toBeGreaterThan(3);
      expect(SEVERITY_BADGE_CLASS[s]).toBeTruthy();
    }
  });
  it("textes d'état", () => {
    expect(INSIGHTS_EMPTY_TEXT).toBe(EMPTY_TEXT);
    expect(INSIGHTS_ERROR_TEXT).toBe("Les points d'attention n'ont pas pu être calculés. Le reste de la page n'est pas concerné.");
  });
});
