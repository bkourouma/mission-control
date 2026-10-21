import { describe, expect, it } from "vitest";
import { barPercent, deviceHasNoData, formatUsd, selectedLocationLabel, sharePercent, toggleTag, weekLabel } from "./logic";

describe("weekLabel", () => {
  it("formate une semaine", () => expect(weekLabel("2026-10-12")).toMatch(/^semaine du 12 oct/));
  it("tolère l'absence ou une date invalide", () => {
    expect(weekLabel(null)).toBe("—");
    expect(weekLabel("n'importe quoi")).toBe("—");
  });
});

describe("toggleTag", () => {
  it("ajoute puis retire", () => {
    expect(toggleTag([], "Blog")).toEqual(["blog"]);
    expect(toggleTag(["blog", "seo"], "blog")).toEqual(["seo"]);
  });
  it("ignore une étiquette vide", () => expect(toggleTag(["a"], "  ")).toEqual(["a"]));
});

describe("barPercent", () => {
  it("proportionnel au maximum", () => expect(barPercent(5, 10)).toBe(50));
  it("zéro reste zéro, le non nul reste visible", () => {
    expect(barPercent(0, 10)).toBe(0);
    expect(barPercent(1, 1000)).toBe(2);
  });
  it("maximum nul ou invalide", () => {
    expect(barPercent(3, 0)).toBe(0);
    expect(barPercent(NaN, 5)).toBe(0);
  });
});

describe("sharePercent", () => {
  it("calcule une part", () => expect(sharePercent(1, 3)).toBe(33.3));
  it("total nul : null", () => expect(sharePercent(1, 0)).toBeNull());
});

describe("formatUsd", () => {
  it("formate un montant", () => expect(formatUsd(12.5)).toBe("12,5\u00a0$"));
});

describe("réglages", () => {
  const ctx = {
    settings: { locationCode: 2384 },
    options: { devicesWithData: ["mobile"], locations: [{ code: 2384, label: "Côte d'Ivoire" }] },
  } as never;
  it("libellé du lieu", () => expect(selectedLocationLabel(ctx)).toBe("Côte d'Ivoire"));
  it("appareil sans relevé", () => {
    expect(deviceHasNoData(ctx, "desktop")).toBe(true);
    expect(deviceHasNoData(ctx, "mobile")).toBe(false);
  });
});
