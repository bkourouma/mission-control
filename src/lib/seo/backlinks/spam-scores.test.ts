import { describe, expect, it } from "vitest";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";
import type { KeywordCacheStore } from "@/lib/seo/keywords-research/engine-types";
import { backlinksTarget } from "./cost";
import { domainKey, linkKey, readSpamScores } from "./spam-scores";
import { BACKLINKS_CACHE_KINDS, BACKLINKS_CACHE_LANGUAGE_CODE, BACKLINKS_CACHE_LOCATION_CODE, SURVEY_LIMITS } from "./types";

async function put(cache: KeywordCacheStore, id: "domains" | "links", payload: unknown, collectedAt = new Date("2020-01-01T00:00:00Z")) {
  await cache.put(BACKLINKS_CACHE_KINDS[id], backlinksTarget(id, "exemple.com", SURVEY_LIMITS), BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE, { payload, itemCount: 1, collectedAt });
}

describe("readSpamScores", () => {
  it("lit les scores par domaine et par lien, même dans un cache périmé", async () => {
    const cache = createMemoryKeywordCache();
    await put(cache, "domains", { v: 1, data: { total: 2, items: [{ domain: "A.com", spamScore: 45 }, { domain: "b.com", spamScore: null }] } });
    await put(cache, "links", { v: 1, data: { total: 1, items: [{ urlFrom: "https://a.com/p", urlTo: "https://exemple.com/", spamScore: 12 }] } });
    const scores = await readSpamScores(cache, "https://www.exemple.com/");
    expect(scores.domains.get(domainKey("a.com"))).toBe(45);
    expect(scores.domains.has("b.com")).toBe(false);
    expect(scores.links.get(linkKey("https://a.com/p", "https://exemple.com/"))).toBe(12);
  });

  it("cache absent, charge illisible ou score hors plage : tables vides, sans erreur", async () => {
    const empty = await readSpamScores(createMemoryKeywordCache(), "exemple.com");
    expect(empty.domains.size + empty.links.size).toBe(0);

    const cache = createMemoryKeywordCache();
    await put(cache, "domains", "pas un objet");
    await put(cache, "links", { v: 2, data: { items: [{ urlFrom: "x", urlTo: "y", spamScore: 5 }] } });
    expect((await readSpamScores(cache, "exemple.com")).links.size).toBe(0);

    const bad = createMemoryKeywordCache();
    await put(bad, "domains", { v: 1, data: { items: [{ domain: "a.com", spamScore: 500 }, null, { domain: 3, spamScore: 4 }] } });
    expect((await readSpamScores(bad, "exemple.com")).domains.size).toBe(0);
  });

  it("un cache qui lève une erreur : tables vides", async () => {
    const broken: KeywordCacheStore = { get: async () => { throw new Error("boom"); }, put: async () => {} };
    const s = await readSpamScores(broken, "exemple.com");
    expect(s.domains.size).toBe(0);
  });

  it("domaine du site illisible : vide", async () => {
    expect((await readSpamScores(createMemoryKeywordCache(), "")).links.size).toBe(0);
  });
});
