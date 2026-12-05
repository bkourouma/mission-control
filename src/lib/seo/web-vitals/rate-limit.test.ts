import { beforeEach, describe, expect, it } from "vitest";
import {
  allowGlobal,
  allowLookup,
  allowSite,
  cachedKey,
  forgetKey,
  GLOBAL_LIMIT,
  KEY_CACHE_MAX,
  KEY_CACHE_TTL_MS,
  LOOKUP_LIMIT,
  NEGATIVE_KEY_CACHE_TTL_MS,
  rememberKey,
  resetWebVitalsRegistry,
  SITE_LIMIT,
  takeToken,
  WEB_VITALS_REGISTRY_KEY,
  webVitalsRegistrySizes,
} from "./rate-limit";

beforeEach(() => resetWebVitalsRegistry());

const T0 = 1_000_000;
const drain = (fn: (now: number) => boolean, now: number) => {
  let n = 0;
  while (fn(now) && n < 100_000) n++;
  return n;
};

describe("seau à jetons", () => {
  it("rafale puis recharge continue", () => {
    const b = { tokens: 2, updatedAt: 0 };
    const limit = { capacity: 2, perSecond: 1 };
    expect(takeToken(b, limit, 0)).toBe(true);
    expect(takeToken(b, limit, 0)).toBe(true);
    expect(takeToken(b, limit, 0)).toBe(false);
    expect(takeToken(b, limit, 500)).toBe(false);
    expect(takeToken(b, limit, 1000)).toBe(true);
    expect(takeToken(b, limit, 100_000)).toBe(true);
    expect(b.tokens).toBeLessThanOrEqual(limit.capacity);
  });

  it("limites globale, de recherche et par site", () => {
    expect(drain(allowGlobal, T0)).toBe(GLOBAL_LIMIT.capacity);
    expect(drain(allowLookup, T0)).toBe(LOOKUP_LIMIT.capacity);
    expect(drain((now) => allowSite("site-a", now), T0)).toBe(SITE_LIMIT.capacity);
    // Un autre site a son propre seau.
    expect(allowSite("site-b", T0)).toBe(true);
    // Une minute plus tard, le site a récupéré 120 envois.
    expect(drain((now) => allowSite("site-a", now), T0 + 60_000)).toBe(SITE_LIMIT.capacity);
  });

  it("registre posé sur globalThis", () => {
    allowGlobal(T0);
    expect((globalThis as Record<string, unknown>)[WEB_VITALS_REGISTRY_KEY]).toBeTruthy();
  });
});

describe("cache des clés", () => {
  it("positif et négatif, expiration, oubli", () => {
    expect(cachedKey("k1", T0)).toEqual({ hit: false });
    rememberKey("k1", "site-1", T0);
    rememberKey("k2", null, T0);
    expect(cachedKey("k1", T0 + 1)).toEqual({ hit: true, siteId: "site-1" });
    expect(cachedKey("k2", T0 + 1)).toEqual({ hit: true, siteId: null });
    expect(cachedKey("k1", T0 + KEY_CACHE_TTL_MS)).toEqual({ hit: false });
    expect(cachedKey("k2", T0 + KEY_CACHE_TTL_MS)).toEqual({ hit: true, siteId: null });
    expect(cachedKey("k2", T0 + NEGATIVE_KEY_CACHE_TTL_MS)).toEqual({ hit: false });
    rememberKey("k3", "site-3", T0);
    forgetKey("k3");
    expect(cachedKey("k3", T0)).toEqual({ hit: false });
    forgetKey(null);
  });

  it("taille bornée : les plus anciennes entrées sont évincées", () => {
    for (let i = 0; i < KEY_CACHE_MAX + 50; i++) rememberKey(`cle-${i}`, null, T0);
    expect(webVitalsRegistrySizes().keys).toBe(KEY_CACHE_MAX);
    expect(cachedKey("cle-0", T0)).toEqual({ hit: false });
    expect(cachedKey(`cle-${KEY_CACHE_MAX + 49}`, T0)).toEqual({ hit: true, siteId: null });
  });
});
