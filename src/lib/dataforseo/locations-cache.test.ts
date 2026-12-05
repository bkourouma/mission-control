import { describe, expect, it, vi } from "vitest";
import { createLocationsCache, LOCATIONS_CACHE_TTL_MS } from "./locations-cache";
import type { DataForSeoLocation } from "./locations";

const LIST: DataForSeoLocation[] = [{ code: 1, name: "Abidjan,Abidjan,Ivory Coast", countryIso: "CI", type: "City" }];

describe("createLocationsCache", () => {
  it("un seul appel pour deux résolutions successives", async () => {
    const cache = createLocationsCache({ now: () => 0 });
    const load = vi.fn(async () => LIST);
    expect(await cache.get("ci", load)).toBe(LIST);
    expect(await cache.get("CI", load)).toBe(LIST);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("dédoublonne les appels simultanés", async () => {
    const cache = createLocationsCache({ now: () => 0 });
    let resolve!: (v: DataForSeoLocation[]) => void;
    const load = vi.fn(() => new Promise<DataForSeoLocation[]>((r) => (resolve = r)));
    const a = cache.get("ci", load);
    const b = cache.get("ci", load);
    resolve(LIST);
    expect(await a).toBe(LIST);
    expect(await b).toBe(LIST);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("un pays a sa propre entrée", async () => {
    const cache = createLocationsCache({ now: () => 0 });
    const load = vi.fn(async () => LIST);
    await cache.get("ci", load);
    await cache.get("fr", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("expire après la durée (7 jours par défaut)", async () => {
    let t = 1_000;
    const cache = createLocationsCache({ now: () => t });
    const load = vi.fn(async () => LIST);
    await cache.get("ci", load);
    t += LOCATIONS_CACHE_TTL_MS - 1;
    await cache.get("ci", load);
    expect(load).toHaveBeenCalledTimes(1);
    t += 1;
    await cache.get("ci", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("un échec n'est pas mis en cache : l'appel suivant réessaie", async () => {
    const cache = createLocationsCache({ now: () => 0 });
    const load = vi.fn<() => Promise<DataForSeoLocation[]>>().mockRejectedValueOnce(new Error("réseau")).mockResolvedValueOnce(LIST);
    await expect(cache.get("ci", load)).rejects.toThrow("réseau");
    expect(await cache.get("ci", load)).toBe(LIST);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("clear vide le cache", async () => {
    const cache = createLocationsCache({ now: () => 0 });
    const load = vi.fn(async () => LIST);
    await cache.get("ci", load);
    cache.clear();
    await cache.get("ci", load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
