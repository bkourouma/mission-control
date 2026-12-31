import { describe, expect, it } from "vitest";
import type { ParsedSerp } from "@/lib/dataforseo/serp-parse";
import { baseRankTag, buildRankData, buildRankTag, expandCombinations, ownRankInScope, parseRankTag, rankKeyString } from "@/lib/seo/rank-collect-logic";
import { parseFeatureHolders, parseRankResults, parseSerpFeatures } from "@/lib/seo/rank-types";

function serp(overrides: Partial<ParsedSerp> = {}, ownAt?: Record<number, { domain: string; url: string }>): ParsedSerp {
  const organic = Array.from({ length: 100 }, (_, i) => {
    const rank = i + 1;
    const own = ownAt?.[rank];
    const domain = own?.domain ?? `autre-${rank}.net`;
    return { rank, absoluteRank: rank, domain, url: own?.url ?? `https://${domain}/p`, title: `T${rank}` };
  });
  return {
    taskId: "t1",
    keyword: "audit seo",
    locationCode: 2384,
    languageCode: "fr",
    device: "desktop",
    checkedAt: new Date("2026-10-21T10:00:00Z"),
    organic,
    features: [],
    featureDomains: {},
    ...overrides,
  };
}

describe("étiquettes de tâche", () => {
  it("aller-retour", () => {
    const key = { keywordId: "ckabc123", device: "mobile" as const, locationCode: 2384, weekStart: "2026-10-19" };
    const tag = buildRankTag(key);
    expect(tag).toBe("acc:ckabc123:m:2384:2026-10-19");
    expect(parseRankTag(tag)).toEqual(key);
    const desktop = { ...key, device: "desktop" as const };
    expect(buildRankTag(desktop)).toBe("acc:ckabc123:d:2384:2026-10-19");
    expect(parseRankTag(buildRankTag(desktop))).toEqual(desktop);
  });

  it("identifiant de mot-clé contenant des deux-points", () => {
    const key = { keywordId: "a:b", device: "desktop" as const, locationCode: 2250, weekStart: "2026-10-12" };
    expect(parseRankTag(buildRankTag(key))).toEqual(key);
  });

  it("suffixe :od (relevé à la demande) : construit, relu, propriété absente sinon", () => {
    const key = { keywordId: "ckabc123", device: "mobile" as const, locationCode: 2384, weekStart: "2026-10-19" };
    const od = { ...key, onDemand: true };
    expect(buildRankTag(od)).toBe("acc:ckabc123:m:2384:2026-10-19:od");
    expect(buildRankTag({ ...key, onDemand: false })).toBe("acc:ckabc123:m:2384:2026-10-19");
    expect(parseRankTag("acc:ckabc123:m:2384:2026-10-19:od")).toEqual(od);
    expect(parseRankTag("acc:ckabc123:m:2384:2026-10-19")).not.toHaveProperty("onDemand");
    expect(parseRankTag("acc:a:b:d:2250:2026-10-12:od")).toEqual({ keywordId: "a:b", device: "desktop", locationCode: 2250, weekStart: "2026-10-12", onDemand: true });
    expect(parseRankTag("acc:k:d:2384:2026-10-19:od:od")).toBeNull();
    expect(parseRankTag("acc:k:d:2384:2026-10-19:odx")).toBeNull();
  });

  it("baseRankTag : étiquette hebdomadaire équivalente ; rankKeyString ignore onDemand", () => {
    expect(baseRankTag("acc:k:d:2384:2026-10-19:od")).toBe("acc:k:d:2384:2026-10-19");
    expect(baseRankTag("acc:k:d:2384:2026-10-19")).toBe("acc:k:d:2384:2026-10-19");
    const key = { keywordId: "k", device: "desktop" as const, locationCode: 2384, weekStart: "2026-10-19" };
    expect(rankKeyString({ ...key, onDemand: true })).toBe(rankKeyString(key));
  });

  it("étiquettes étrangères ou malformées -> null", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "site:abc:2026-10-19",
      "acc:",
      "acc:k:x:2384:2026-10-19",
      "acc:k:d:abc:2026-10-19",
      "acc:k:d:2384:2026-13-40",
      "acc:k:d:2384:2026-02-30",
      "acc:k:d:2384:2026-10-19:extra",
      "acc::d:2384:2026-10-19",
      "xacc:k:d:2384:2026-10-19",
    ]) {
      expect(parseRankTag(bad)).toBeNull();
    }
  });
});

describe("relevé depuis une réponse SERP", () => {
  const site = { domain: "exemple.com", scope: "DOMAIN" as const, scopeValue: "exemple.com" };

  it("non classé : position et URL nulles, 100 résultats", () => {
    const data = buildRankData(serp(), site, "t1", "fr");
    expect(data.position).toBeNull();
    expect(data.url).toBeNull();
    expect(data.source).toBe("dataforseo");
    expect(data.taskId).toBe("t1");
    expect(data.checkedAt).toEqual(new Date("2026-10-21T10:00:00Z"));
    expect(parseRankResults(data.results)).toHaveLength(100);
  });

  it("classé : premier résultat du domaine (sous-domaine compris)", () => {
    const parsed = serp({}, { 7: { domain: "blog.exemple.com", url: "https://blog.exemple.com/a" }, 12: { domain: "exemple.com", url: "https://exemple.com/b" } });
    const data = buildRankData(parsed, site, "t1", "fr");
    expect(data.position).toBe(7);
    expect(data.url).toBe("https://blog.exemple.com/a");
  });

  it("scope sous-dossier : premier résultat dont l'URL est dans le dossier", () => {
    const parsed = serp(
      {},
      {
        2: { domain: "exemple.com", url: "https://www.exemple.com/produits/x" },
        5: { domain: "exemple.com", url: "https://www.exemple.com/blogger/y" },
        9: { domain: "exemple.com", url: "https://www.exemple.com/blog/article" },
      },
    );
    const sub = { domain: "exemple.com", scope: "SUBFOLDER" as const, scopeValue: "exemple.com/blog" };
    const data = buildRankData(parsed, sub, "t1", "fr");
    expect(data.position).toBe(9);
    expect(data.url).toBe("https://www.exemple.com/blog/article");
    // Sans portée, c'est le premier résultat du domaine.
    expect(buildRankData(parsed, site, "t1", "fr").position).toBe(2);
    // Aucun résultat dans le dossier : non classé.
    const none = serp({}, { 2: { domain: "exemple.com", url: "https://exemple.com/autre" } });
    expect(buildRankData(none, sub, "t1", "fr").position).toBeNull();
  });

  it("scope page : seule cette page compte", () => {
    const parsed = serp({}, { 3: { domain: "exemple.com", url: "https://exemple.com/a/b" }, 8: { domain: "exemple.com", url: "https://exemple.com/a" } });
    const page = { domain: "exemple.com", scope: "URL" as const, scopeValue: "https://exemple.com/a" };
    expect(buildRankData(parsed, page, "t1", "fr").position).toBe(8);
  });

  it("ownFeatures : seulement les éléments occupés par le site", () => {
    const parsed = serp({
      features: ["ai_overview", "people_also_ask", "images"],
      featureDomains: { ai_overview: ["autre.org"], people_also_ask: ["www.exemple.com"], images: ["exemple.com.evil.net"] },
    });
    const data = buildRankData(parsed, site, "t1", "fr");
    expect(parseSerpFeatures(data.features)).toEqual(["ai_overview", "people_also_ask", "images"]);
    expect(parseSerpFeatures(data.ownFeatures)).toEqual(["people_also_ask"]);
  });

  it("featureHolders : éléments présents avec domaines, normalisés, sans doublon, 10 au plus", () => {
    const many = Array.from({ length: 14 }, (_, i) => `site-${i}.org`);
    const parsed = serp({
      features: ["ai_overview", "people_also_ask", "images", "video"],
      featureDomains: {
        ai_overview: ["Autre.org", "www.autre.org", "https://B.net/page"],
        people_also_ask: many,
        images: [],
        // « video » absent de featureDomains : élément présent sans occupant connu
      },
    });
    const data = buildRankData(parsed, site, "t1", "fr");
    const holders = parseFeatureHolders(data.featureHolders);
    expect(holders.ai_overview).toEqual(["autre.org", "b.net"]);
    expect(holders.people_also_ask).toEqual(many.slice(0, 10));
    expect(Object.keys(holders)).toEqual(["ai_overview", "people_also_ask"]);
    expect(data.featureHolders).toBe(JSON.stringify(holders));
  });

  it("featureHolders : le domaine du site reste présent si la coupe l'écartait", () => {
    const many = [...Array.from({ length: 12 }, (_, i) => `site-${i}.org`), "blog.exemple.com"];
    const data = buildRankData(serp({ features: ["images"], featureDomains: { images: many } }), site, "t1", "fr");
    const holders = parseFeatureHolders(data.featureHolders);
    expect(holders.images).toHaveLength(10);
    expect(holders.images).toContain("blog.exemple.com");
    expect(parseSerpFeatures(data.ownFeatures)).toEqual(["images"]);
  });

  it("featureHolders : aucun élément -> {}", () => {
    expect(buildRankData(serp(), site, "t1", "fr").featureHolders).toBe("{}");
  });

  it("results : 100 au plus, URL seulement pour le top 10", () => {
    const data = buildRankData(serp(), site, "t1", "fr");
    const results = parseRankResults(data.results);
    expect(results).toHaveLength(100);
    expect(results.filter((r) => r[2] !== undefined).map((r) => r[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(results[0]).toEqual([1, "autre-1.net", "https://autre-1.net/p"]);
    expect(results[10]).toEqual([11, "autre-11.net"]);
  });

  it("langue : celle de la réponse, sinon la langue de repli", () => {
    expect(buildRankData(serp({ languageCode: "en" }), site, "t1", "fr").languageCode).toBe("en");
    expect(buildRankData(serp({ languageCode: "" }), site, "t1", "fr").languageCode).toBe("fr");
  });
});

describe("combinaisons attendues", () => {
  const sites = [
    { id: "s1", domain: "a.com", country: "ci", language: "fr" },
    { id: "s2", domain: "b.com", country: "zz", language: "fr" },
  ];
  const kw = (id: string, seoSiteId: string, t: number, extra: { locationCode?: number | null; languageCode?: string | null } = {}) => ({
    id,
    query: `mot ${id}`,
    seoSiteId,
    locationCode: extra.locationCode ?? null,
    languageCode: extra.languageCode ?? null,
    createdAt: new Date(t),
  });

  it("ordre stable, lieu propre au mot-clé prioritaire, pays inconnu compté", () => {
    const { tasks, skippedNoLocation } = expandCombinations(
      sites,
      [kw("k2", "s1", 2000), kw("k1", "s1", 1000), kw("k3", "s2", 1500), kw("k4", "s2", 1600, { locationCode: 2250, languageCode: "EN" })],
      "2026-10-19",
    );
    expect(skippedNoLocation).toBe(1);
    expect(tasks.map((t) => `${t.keywordId}:${t.device}:${t.locationCode}:${t.languageCode}`)).toEqual([
      "k1:desktop:2384:fr",
      "k1:mobile:2384:fr",
      "k2:desktop:2384:fr",
      "k2:mobile:2384:fr",
      "k4:desktop:2250:en",
      "k4:mobile:2250:en",
    ]);
    expect(tasks[0]!.tag).toBe("acc:k1:d:2384:2026-10-19");
    expect(tasks[0]!.seDomain).toBe("google.ci");
    expect(tasks[4]!.seDomain).toBe("google.fr");
  });

  it("mot-clé avec code de ville : seDomain déduit du pays du site", () => {
    const { tasks } = expandCombinations(sites, [kw("kCity", "s1", 1000, { locationCode: 1010646 })], "2026-10-19");
    expect(tasks).toHaveLength(2);
    expect(tasks.every((t) => t.seDomain === "google.ci")).toBe(true);
  });
});

describe("garde-fou URL google.com/goto", () => {
  it("ne stocke jamais une redirection google.com/goto dans SeoRankCheck.url tout en conservant le rang si le domaine est connu", () => {
    const site = { domain: "immotopia.cloud", scope: "DOMAIN" as const, scopeValue: "immotopia.cloud" };
    const parsedGoto = serp({
      organic: [
        { rank: 1, absoluteRank: 1, domain: "zenapi.immo", url: "https://zenapi.immo/", title: "ZenAPI" },
        { rank: 2, absoluteRank: 2, domain: "immotopia.cloud", url: "https://www.google.com/goto?url=CAES123", title: "ImmoTopia" },
      ],
    });
    expect(ownRankInScope(parsedGoto, site)).toEqual({ rank: 2, url: null });
    const data = buildRankData(parsedGoto, site, "t-goto", "fr");
    expect(data.position).toBe(2);
    expect(data.url).toBeNull();
    expect(data.results).not.toContain("google.com/goto");
  });
});
