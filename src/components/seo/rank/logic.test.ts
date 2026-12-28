import { describe, expect, it } from "vitest";
import { barPercent, deviceHasNoData, formatUsd, latestCheckSentence, selectedLocationLabel, seriesFreshnessLine, sharePercent, staleBannerText, toggleTag, weekLabel } from "./logic";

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

const series = (device: "desktop" | "mobile", mobile: [string | null, number | null], desktop: [string | null, number | null]) => ({
  device,
  latestCheckedAt: (device === "mobile" ? mobile : desktop)[0],
  ageDays: (device === "mobile" ? mobile : desktop)[1],
  stale: false,
  byDevice: {
    mobile: { latestCheckedAt: mobile[0], ageDays: mobile[1] },
    desktop: { latestCheckedAt: desktop[0], ageDays: desktop[1] },
  },
});
const ASOF = "2026-11-18T08:00:00.000Z";

describe("seriesFreshnessLine", () => {
  it("date réelle et âge, sans double point", () => {
    const line = seriesFreshnessLine({ asOf: ASOF, latestWeekAny: null, freshness: series("mobile", ["2026-11-16T04:00:00.000Z", 2], [null, null]) });
    expect(line).toBe("Dernier relevé Mobile : 16 nov. (il y a 2 j).");
    expect(line).not.toContain("..");
  });
  it("appareil sans relevé : le dit et cite l'autre appareil", () => {
    const line = seriesFreshnessLine({ asOf: ASOF, latestWeekAny: null, freshness: series("desktop", ["2026-11-16T04:00:00.000Z", 2], [null, null]) });
    expect(line).toBe("Aucun relevé Ordinateur pour ce lieu. Dernier relevé Mobile : 16 nov. (il y a 2 j).");
  });
  it("aucun relevé nulle part", () => {
    expect(seriesFreshnessLine({ asOf: ASOF, latestWeekAny: null, freshness: series("desktop", [null, null], [null, null]) })).toBe("Aucun relevé Ordinateur pour ce lieu.");
  });
  it("sans fraîcheur : repli sur la semaine, sans double point", () => {
    const line = seriesFreshnessLine({ latestWeekAny: "2026-10-12", freshness: undefined });
    expect(line).toBe("Relevés jusqu'à la semaine du 12 oct.");
    expect(line).not.toContain("..");
    expect(seriesFreshnessLine({ latestWeekAny: null, freshness: undefined })).toBe("Aucun relevé pour le moment.");
  });
});

describe("staleBannerText", () => {
  it("date, âge, avertissement hebdomadaire, sans promesse de prochain relevé", () => {
    const text = staleBannerText({ device: "mobile", latestCheckedAt: "2026-11-05T04:00:00.000Z", ageDays: 13 }, ASOF);
    expect(text).toBe("Relevés anciens : le dernier relevé Mobile date du 5 nov. (il y a 13 j). Les positions affichées peuvent ne plus refléter Google ; les relevés sont hebdomadaires.");
    expect(text).not.toContain("..");
  });
  it("sans date", () => expect(staleBannerText({ device: "desktop", latestCheckedAt: null, ageDays: null })).toContain("aucun relevé daté"));
});

describe("latestCheckSentence", () => {
  it("prend le relevé le plus récent des deux appareils", () => {
    expect(latestCheckSentence({ asOf: ASOF, freshness: series("desktop", ["2026-11-16T04:00:00.000Z", 2], ["2026-11-01T04:00:00.000Z", 17]) })).toBe("dernier relevé Mobile : 16 nov. (il y a 2 j)");
  });
  it("inconnu : null", () => expect(latestCheckSentence({ freshness: undefined })).toBeNull());
});
