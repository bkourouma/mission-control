import { describe, expect, it } from "vitest";
import { devicesComparisonLabel, positionText } from "./rank-metrics-devices";

describe("positionText", () => {
  it("rang, Hors top 100, pas relevé : jamais « >100 » ni « 100 »", () => {
    expect(positionText(4)).toBe("4");
    expect(positionText(null)).toBe("Hors top 100");
    expect(positionText(null, false)).toBe("pas relevé");
    expect(positionText(null)).not.toContain(">100");
  });
});

describe("devicesComparisonLabel", () => {
  it("Desktop d'abord, Mobile ensuite, quel que soit l'appareil affiché", () => {
    expect(devicesComparisonLabel({ device: "mobile", checked: true, position: 1 }, { device: "desktop", checked: true, position: 4 })).toBe("Desktop 4 · Mobile 1");
    expect(devicesComparisonLabel({ device: "desktop", checked: true, position: 4 }, { device: "mobile", checked: true, position: 1 })).toBe("Desktop 4 · Mobile 1");
  });
  it("non classé et non relevé", () => {
    expect(devicesComparisonLabel({ device: "desktop", checked: true, position: null }, { device: "mobile", checked: false, position: null })).toBe("Desktop Hors top 100 · Mobile pas relevé");
  });
  it("sans autre appareil : chaîne vide", () => {
    expect(devicesComparisonLabel({ device: "desktop", checked: true, position: 2 }, null)).toBe("");
    expect(devicesComparisonLabel({ device: "desktop", checked: true, position: 2 }, undefined)).toBe("");
  });
});
