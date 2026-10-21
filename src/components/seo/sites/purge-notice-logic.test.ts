import { describe, expect, it } from "vitest";
import { purgeMessages, shouldAutoRefresh } from "./purge-notice-logic";

describe("purgeMessages", () => {
  it("aucun message sans purge", () => {
    expect(purgeMessages(undefined)).toEqual([]);
    expect(purgeMessages({ gsc: false, ga4: false })).toEqual([]);
  });
  it("un message par source, nommée", () => {
    expect(purgeMessages({ gsc: true, ga4: false })).toEqual([expect.stringContaining("données Search Console en cours")]);
    expect(purgeMessages({ gsc: false, ga4: true })).toEqual([expect.stringContaining("données GA4 en cours")]);
    expect(purgeMessages({ gsc: true, ga4: true })).toHaveLength(2);
  });
});

describe("shouldAutoRefresh", () => {
  it("seulement avec une purge et un onglet visible", () => {
    expect(shouldAutoRefresh({ gsc: true, ga4: false }, true)).toBe(true);
    expect(shouldAutoRefresh({ gsc: true, ga4: false }, false)).toBe(false);
    expect(shouldAutoRefresh({ gsc: false, ga4: false }, true)).toBe(false);
    expect(shouldAutoRefresh(undefined, true)).toBe(false);
  });
});
