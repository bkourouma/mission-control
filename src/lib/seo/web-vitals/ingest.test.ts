import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { site: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));
const recordVitalsBeacon = vi.fn();
vi.mock("./store", () => ({ recordVitalsBeacon: (...a: unknown[]) => recordVitalsBeacon(...a) }));

import { handleVitalsBeacon } from "./ingest";
import { allowGlobal, GLOBAL_LIMIT, rememberKey, resetWebVitalsRegistry } from "./rate-limit";

const KNOWN = "K".repeat(32);
const NOW = new Date("2026-12-07T10:00:00Z");
const beacon = () =>
  new Request("http://localhost/api/ingest/web-vitals/x", {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ v: 1, p: "/", d: "mobile", m: { LCP: 1200 } }),
  });

beforeEach(() => {
  resetWebVitalsRegistry();
  vi.clearAllMocks();
  findUnique.mockResolvedValue(null);
  recordVitalsBeacon.mockResolvedValue(undefined);
});

describe("seau global et clés connues", () => {
  it("seau global épuisé par des clés inconnues : une clé connue (en cache) passe encore, une clé inconnue est refusée", async () => {
    rememberKey(KNOWN, "site-1", NOW.getTime());
    while (allowGlobal(NOW.getTime())) {
      /* vide le seau global, comme une inondation de clés inventées */
    }
    expect(GLOBAL_LIMIT.capacity).toBeGreaterThan(0);
    expect(await handleVitalsBeacon(beacon(), KNOWN, NOW)).toBe(204);
    expect(await handleVitalsBeacon(beacon(), "U".repeat(32), NOW)).toBe(429);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("une clé connue ne consomme aucun jeton global", async () => {
    rememberKey(KNOWN, "site-1", NOW.getTime());
    for (let i = 0; i < 20; i++) await handleVitalsBeacon(beacon(), KNOWN, NOW);
    let left = 0;
    while (allowGlobal(NOW.getTime())) left++;
    expect(left).toBe(GLOBAL_LIMIT.capacity);
  });
});
