import { describe, expect, it } from "vitest";
import { formatDevicesFr, normalizeDevices } from "@/lib/seo/rank-releve-selection";

describe("normalizeDevices / formatDevicesFr", () => {
  it("dédoublonne et ordonne : ordinateur puis mobile", () => {
    expect(normalizeDevices(["mobile", "desktop", "mobile"])).toEqual(["desktop", "mobile"]);
    expect(normalizeDevices(["mobile"])).toEqual(["mobile"]);
    expect(normalizeDevices([])).toEqual([]);
  });

  it("libellés français", () => {
    expect(formatDevicesFr(["mobile", "desktop"])).toBe("ordinateur et mobile");
    expect(formatDevicesFr(["desktop"])).toBe("ordinateur");
    expect(formatDevicesFr(["mobile"], true)).toBe("Mobile");
  });
});
