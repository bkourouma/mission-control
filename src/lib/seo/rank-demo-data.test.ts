import { describe, expect, it } from "vitest";
import { normalizeUrl } from "@/lib/seo/rank-metrics-core";
import { buildDemoRankData, DEMO_COMPETITOR_DOMAINS, DEMO_HOLDER_WEEKS } from "@/lib/seo/rank-demo-data";
import { parseFeatureHolders, parseRankResults, parseSerpFeatures, weekStartOf } from "@/lib/seo/rank-types";

describe("buildDemoRankData", () => {
  const data = buildDemoRankData();

  it("est déterministe (même graine, mêmes lignes) et dépend de la graine", () => {
    expect(JSON.stringify(buildDemoRankData())).toBe(JSON.stringify(data));
    expect(JSON.stringify(buildDemoRankData({ seed: 7 }))).not.toBe(JSON.stringify(data));
  });

  it("60 mots-clés, 14 semaines de lundis, deux appareils", () => {
    expect(data.keywords).toHaveLength(60);
    expect(new Set(data.keywords.map((k) => k.query)).size).toBe(60);
    expect(data.weeks).toHaveLength(14);
    expect(data.weeks.every((w) => weekStartOf(new Date(`${w}T00:00:00Z`)) === w)).toBe(true);
    expect(data.weeks[13]).toBe("2026-10-19");
    expect(data.checks).toHaveLength(60 * 14 * 2);
    expect(new Set(data.checks.map((c) => c.device))).toEqual(new Set(["mobile", "desktop"]));
    const keys = data.checks.map((c) => `${c.keywordId}|${c.device}|${c.locationCode}|${c.weekStart}`);
    expect(new Set(keys).size).toBe(keys.length); // contrainte unique de SeoRankCheck
  });

  it("couvre les cas utiles : non classés, entrées / sorties, cannibalisation, cibles variées, volumes inconnus", () => {
    const mobile = data.checks.filter((c) => c.device === "mobile");
    expect(mobile.some((c) => c.position === null)).toBe(true);
    expect(mobile.every((c) => c.position === null || (c.position >= 1 && c.position <= 100))).toBe(true);
    expect(data.keywords.some((k) => k.page === null)).toBe(true);
    expect(data.keywords.some((k) => k.page?.startsWith("/"))).toBe(true);
    expect(data.keywords.some((k) => k.page?.startsWith("https://"))).toBe(true);
    const urlsByKeyword = new Map<string, Set<string>>();
    for (const c of mobile) if (c.url) urlsByKeyword.set(c.keywordId, (urlsByKeyword.get(c.keywordId) ?? new Set()).add(normalizeUrl(c.url) ?? ""));
    expect([...urlsByKeyword.values()].some((s) => s.size >= 2)).toBe(true);
    expect(data.metrics.some((m) => m.volume === null)).toBe(true);
    expect(data.metrics.some((m) => m.volume === 0)).toBe(true);
    expect(data.metrics.length).toBeLessThan(data.keywords.length); // quelques mots-clés sans métrique
    expect(data.checks.some((c) => JSON.parse(c.features).length > 0)).toBe(true);
    expect(data.checks.some((c) => JSON.parse(c.ownFeatures).length > 0)).toBe(true);
  });

  it("results (top 20, trois concurrents) seulement pour les deux dernières semaines", () => {
    const withResults = data.checks.filter((c) => c.results !== "[]");
    expect(new Set(withResults.map((c) => c.weekStart))).toEqual(new Set(data.weeks.slice(-2)));
    const domains = new Set<string>();
    for (const c of withResults) {
      const results = parseRankResults(c.results);
      expect(results).toHaveLength(20);
      expect(results.map((r) => r[0])).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
      for (const [, d] of results) domains.add(d);
    }
    for (const d of DEMO_COMPETITOR_DOMAINS) expect(domains.has(d)).toBe(true);
    expect(data.competitors.map((c) => c.domain)).toEqual([...DEMO_COMPETITOR_DOMAINS]);
  });

  it("featureHolders : cohérents avec features et ownFeatures, seulement pour les dernières semaines", () => {
    const recent = new Set(data.weeks.slice(-DEMO_HOLDER_WEEKS));
    for (const c of data.checks) {
      if (!recent.has(c.weekStart)) {
        expect(c.featureHolders).toBe("{}");
        continue;
      }
      const features = parseSerpFeatures(c.features);
      const own = parseSerpFeatures(c.ownFeatures);
      const holders = parseFeatureHolders(c.featureHolders);
      for (const feature of Object.keys(holders)) expect(features).toContain(feature);
      for (const feature of features) {
        const owned = (holders[feature] ?? []).includes("exemple.com");
        expect(owned).toBe(own.includes(feature));
      }
    }
    const recentHolders = data.checks.filter((c) => recent.has(c.weekStart)).map((c) => parseFeatureHolders(c.featureHolders));
    expect(recentHolders.some((h) => Object.values(h).some((d) => d.some((x) => (DEMO_COMPETITOR_DOMAINS as readonly string[]).includes(x))))).toBe(true);
    // Certains éléments présents n'ont pas d'occupant identifié.
    const unidentified = data.checks.some((c) => recent.has(c.weekStart) && parseSerpFeatures(c.features).some((f) => !parseFeatureHolders(c.featureHolders)[f]));
    expect(unidentified).toBe(true);
  });

  it("options : nombre de mots-clés et de semaines", () => {
    const small = buildDemoRankData({ keywordCount: 5, weeks: 3 });
    expect(small.keywords).toHaveLength(5);
    expect(small.weeks).toHaveLength(3);
    expect(small.checks).toHaveLength(5 * 3 * 2);
  });
});
