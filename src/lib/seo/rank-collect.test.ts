import { describe, expect, it } from "vitest";
import type { ParsedSerp } from "@/lib/dataforseo/serp-parse";
import {
  baseRankTag,
  buildRankData,
  buildRankTag,
  classifySerpCheck,
  confirmTier,
  depthReadOf,
  expandCombinations,
  maxConfirmPerSiteWeek,
  ownRankInScope,
  ownUrlsInScope,
  parseRankTag,
  rankKeyString,
} from "@/lib/seo/rank-collect-logic";
import { parseFeatureHolders, parseOwnUrls, parseRankResults, parseSerpFeatures } from "@/lib/seo/rank-types";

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

  it("suffixe :cf (confirmation automatique bornée) : construit, relu, baseRankTag et rankKeyString cohérents", () => {
    const key = { keywordId: "ckabc123", device: "desktop" as const, locationCode: 2384, weekStart: "2026-10-19" };
    const cf = { ...key, confirm: true };
    expect(buildRankTag(cf)).toBe("acc:ckabc123:d:2384:2026-10-19:cf");
    expect(parseRankTag("acc:ckabc123:d:2384:2026-10-19:cf")).toEqual(cf);
    expect(parseRankTag("acc:ckabc123:d:2384:2026-10-19")).not.toHaveProperty("confirm");
    expect(baseRankTag("acc:ckabc123:d:2384:2026-10-19:cf")).toBe("acc:ckabc123:d:2384:2026-10-19");
    expect(rankKeyString(cf)).toBe(rankKeyString(key));
    expect(parseRankTag("acc:k:d:2384:2026-10-19:cf:cf")).toBeNull();
    expect(parseRankTag("acc:k:d:2384:2026-10-19:od:cf")).toBeNull();
    expect(parseRankTag("acc:k:d:2384:2026-10-19:cfx")).toBeNull();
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
    expect(parseOwnUrls(data.ownUrls)).toEqual([]);
  });
});

describe("ownUrlsInScope", () => {
  it("extrait jusqu'à 5 couples [rank, url] du domaine et de ses alias, sans jamais inclure google.com/goto", () => {
    const parsed = serp({
      organic: [
        { rank: 1, absoluteRank: 1, domain: "autre.net", url: "https://autre.net/", title: "Autre" },
        { rank: 2, absoluteRank: 2, domain: "immotopia.cloud", url: "https://www.google.com/goto?url=CAES1", title: "Goto" },
        { rank: 3, absoluteRank: 3, domain: "immotopia.cloud", url: "https://immotopia.cloud/a", title: "A" },
        { rank: 5, absoluteRank: 5, domain: "immotopia.ci", url: "https://immotopia.ci/b", title: "B" },
        { rank: 8, absoluteRank: 8, domain: "blog.immotopia.cloud", url: "https://blog.immotopia.cloud/c", title: "C" },
        { rank: 12, absoluteRank: 12, domain: "immotopia.cloud", url: "https://immotopia.cloud/d", title: "D" },
        { rank: 19, absoluteRank: 19, domain: "immotopia.net", url: "https://immotopia.net/e", title: "E" },
        { rank: 25, absoluteRank: 25, domain: "immotopia.cloud", url: "https://immotopia.cloud/f", title: "F" },
      ],
    });
    const urls = ownUrlsInScope(parsed.organic, "immotopia.cloud", "DOMAIN");
    expect(urls).toEqual([
      [3, "https://immotopia.cloud/a"],
      [5, "https://immotopia.ci/b"],
      [8, "https://blog.immotopia.cloud/c"],
      [12, "https://immotopia.cloud/d"],
      [19, "https://immotopia.net/e"],
    ]);
    expect(urls.every(([, u]) => !u.includes("google.com/goto"))).toBe(true);
  });

  it("respecte la portée SUBFOLDER et URL ainsi que des alias explicites", () => {
    const organic = [
      { rank: 1, absoluteRank: 1, domain: "exemple.com", url: "https://exemple.com/produits", title: "P" },
      { rank: 4, absoluteRank: 4, domain: "exemple.com", url: "https://exemple.com/blog/un", title: "B1" },
      { rank: 9, absoluteRank: 9, domain: "exemple.com", url: "https://exemple.com/blog/deux", title: "B2" },
      { rank: 11, absoluteRank: 11, domain: "alias-custom.ci", url: "https://alias-custom.ci/x", title: "X" },
    ];
    expect(ownUrlsInScope(organic, "exemple.com", { scope: "SUBFOLDER", scopeValue: "exemple.com/blog" })).toEqual([
      [4, "https://exemple.com/blog/un"],
      [9, "https://exemple.com/blog/deux"],
    ]);
    expect(ownUrlsInScope(organic, "exemple.com", { scope: "URL", scopeValue: "https://exemple.com/blog/un" })).toEqual([
      [4, "https://exemple.com/blog/un"],
    ]);
    expect(ownUrlsInScope(organic, "exemple.com", "DOMAIN", ["alias-custom.ci"])).toEqual([
      [1, "https://exemple.com/produits"],
      [4, "https://exemple.com/blog/un"],
      [9, "https://exemple.com/blog/deux"],
      [11, "https://alias-custom.ci/x"],
    ]);
  });
});

describe("classifySerpCheck & maxConfirmPerSiteWeek", () => {
  const NOW = new Date("2026-10-21T10:00:00Z");
  const PREV_WEEK = new Date("2026-10-14T10:00:00Z");

  it("ERREUR : 40102, SERP vide, < 10 organiques sans position ou goto non résolu, gotoRatio > 0.3", () => {
    expect(classifySerpCheck({ parsed: serp({ organic: [], resolvedOrganicCount: 0, statusCode: 40102 }), position: null, url: null, now: NOW })).toMatchObject({
      status: "ERREUR",
      statusReason: "no_results_40102",
      confirmStatus: "NONE",
    });
    expect(
      classifySerpCheck({
        parsed: serp({ organic: [], resolvedOrganicCount: 0, statusCode: 40102 }),
        position: null,
        url: null,
        previousOk: { position: 5, checkedAt: PREV_WEEK },
        now: NOW,
      }),
    ).toMatchObject({ status: "ERREUR", statusReason: "no_results_40102", confirmStatus: "PENDING" });

    expect(classifySerpCheck({ parsed: serp({ organic: [], resolvedOrganicCount: 0 }), position: null, url: null, now: NOW })).toMatchObject({
      status: "ERREUR",
      statusReason: "empty_serp",
      confirmStatus: "PENDING",
    });

    const sixOrganic = serp({ organic: serp().organic.slice(0, 6), resolvedOrganicCount: 6, gotoCount: 0, gotoRatio: 0 });
    expect(classifySerpCheck({ parsed: sixOrganic, position: null, url: null, now: NOW })).toMatchObject({
      status: "ERREUR",
      statusReason: "degraded_serp",
      confirmStatus: "PENDING",
    });
    // Même avec position trouvée mais URL google.com/goto non résolue (url null) sur < 10 organiques -> ERREUR
    expect(classifySerpCheck({ parsed: sixOrganic, position: 2, url: null, now: NOW })).toMatchObject({
      status: "ERREUR",
      statusReason: "degraded_serp",
      confirmStatus: "PENDING",
    });
    // Requête très niche (< 10 organiques) MAIS le site est explicitement classé avec URL propre -> OK !
    expect(classifySerpCheck({ parsed: sixOrganic, position: 2, url: "https://immotopia.cloud/page", now: NOW })).toMatchObject({
      status: "OK",
      statusReason: null,
      confirmStatus: "NONE",
    });

    // gotoRatio > 0.3 -> ERREUR goto_unresolved
    const poisoned = serp({ resolvedOrganicCount: 20, gotoCount: 40, gotoRatio: 0.4 });
    expect(classifySerpCheck({ parsed: poisoned, position: null, url: null, now: NOW })).toMatchObject({
      status: "ERREUR",
      statusReason: "goto_unresolved",
      confirmStatus: "PENDING",
    });
  });

  it("SUSPECT : chute Top 20 -> null, prioritaire Top 50 -> null, chute numérique > 50, effet salve >= 3 / >= 30 %", () => {
    const healthy = serp({ resolvedOrganicCount: 100, gotoCount: 0, gotoRatio: 0 });
    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, previousOk: { position: 18, checkedAt: PREV_WEEK }, now: NOW }),
    ).toMatchObject({ status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING" });

    // Non prioritaire à 35 -> null : OK ; prioritaire à 35 -> null : SUSPECT
    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, previousOk: { position: 35, checkedAt: PREV_WEEK }, isPriority: false, now: NOW }),
    ).toMatchObject({ status: "OK", confirmStatus: "NONE" });
    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, previousOk: { position: 35, checkedAt: PREV_WEEK }, isPriority: true, now: NOW }),
    ).toMatchObject({ status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING" });

    // Relevé OK trop ancien (> 14 j) -> OK
    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, previousOk: { position: 3, checkedAt: new Date("2026-09-20T10:00:00Z") }, now: NOW }),
    ).toMatchObject({ status: "OK", confirmStatus: "NONE" });

    // Chute numérique > 50 places -> SUSPECT ; exactement 50 -> OK
    expect(
      classifySerpCheck({ parsed: healthy, position: 60, url: "https://immotopia.cloud/p", previousOk: { position: 5, checkedAt: PREV_WEEK }, now: NOW }),
    ).toMatchObject({ status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING" });
    expect(
      classifySerpCheck({ parsed: healthy, position: 55, url: "https://immotopia.cloud/p", previousOk: { position: 5, checkedAt: PREV_WEEK }, now: NOW }),
    ).toMatchObject({ status: "OK", confirmStatus: "NONE" });

    // Effet salve : >= 3 mots-clés OU >= 30 % (avec >= 2)
    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, burst: { droppedToNullCount: 3, previousRankedCount: 25 }, now: NOW }),
    ).toMatchObject({ status: "SUSPECT", statusReason: "burst_drop", confirmStatus: "PENDING" });
    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, burst: { droppedToNullCount: 2, previousRankedCount: 5 }, now: NOW }),
    ).toMatchObject({ status: "SUSPECT", statusReason: "burst_drop", confirmStatus: "PENDING" });
    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, burst: { droppedToNullCount: 2, previousRankedCount: 10 }, now: NOW }),
    ).toMatchObject({ status: "OK", confirmStatus: "NONE" });
  });

  it("confirmation `:cf` : rang retrouvé -> OK/CONFIRMED, null sain -> OK(confirmed_null)/CONFIRMED, dégradé -> ERREUR/EXPIRED", () => {
    const healthy = serp({ resolvedOrganicCount: 100, gotoCount: 0, gotoRatio: 0 });
    expect(
      classifySerpCheck({ parsed: healthy, position: 4, url: "https://immotopia.cloud/p", isConfirmation: true, now: NOW }),
    ).toMatchObject({ status: "OK", statusReason: null, confirmStatus: "CONFIRMED", confirmedAt: NOW });

    expect(
      classifySerpCheck({ parsed: healthy, position: null, url: null, isConfirmation: true, now: NOW }),
    ).toMatchObject({ status: "OK", statusReason: "confirmed_null", confirmStatus: "CONFIRMED", confirmedAt: NOW });

    const degraded = serp({ organic: serp().organic.slice(0, 4), resolvedOrganicCount: 4, gotoCount: 0, gotoRatio: 0 });
    expect(
      classifySerpCheck({ parsed: degraded, position: null, url: null, isConfirmation: true, now: NOW }),
    ).toMatchObject({ status: "ERREUR", statusReason: "degraded_serp", confirmStatus: "EXPIRED", confirmedAt: null });
  });

  it("profondeur lue : `pages_count` fait foi, sauf réponse partielle ou page trop courte", () => {
    const organic = (n: number) => serp().organic.slice(0, n);
    expect(depthReadOf(serp())).toBe(100);
    expect(depthReadOf(serp({ organic: organic(88), pagesCount: 10 }))).toBe(100);
    expect(depthReadOf(serp({ organic: organic(88), pagesCount: 9 }))).toBe(88);
    expect(depthReadOf(serp({ organic: organic(88), pagesCount: 10, statusCode: 40106 }))).toBe(79);
    expect(depthReadOf(serp({ organic: organic(60), pagesCount: 10, statusCode: 40106 }))).toBe(60);
    expect(depthReadOf(serp({ organic: organic(18), pagesCount: 10 }))).toBe(18);
    expect(depthReadOf(serp({ organic: [] }))).toBeNull();
  });

  it("page tronquée : absence sans objet au-delà de la profondeur lue, à confirmer en deçà, jamais confirmée par une page tronquée", () => {
    const short = (n: number) => serp({ organic: serp().organic.slice(0, n), resolvedOrganicCount: n, gotoCount: 0, gotoRatio: 0 });
    const run = (n: number, previous: number | null, extra: Partial<Parameters<typeof classifySerpCheck>[0]> = {}) =>
      classifySerpCheck({ parsed: short(n), position: null, url: null, previousOk: previous === null ? null : { position: previous, checkedAt: PREV_WEEK }, now: NOW, ...extra });
    expect(run(18, 19)).toMatchObject({ status: "OK", statusReason: "truncated_serp", confirmStatus: "NONE", depthRead: 18 });
    expect(run(18, null)).toMatchObject({ status: "OK", statusReason: "truncated_serp", confirmStatus: "NONE" });
    expect(run(19, 6)).toMatchObject({ status: "SUSPECT", statusReason: "truncated_serp", confirmStatus: "PENDING" });
    expect(run(18, 35, { burst: { droppedToNullCount: 9, previousRankedCount: 10 } })).toMatchObject({ status: "OK", statusReason: "truncated_serp" });
    expect(run(48, 6, { isConfirmation: true })).toMatchObject({ status: "SUSPECT", statusReason: "truncated_serp", confirmStatus: "EXPIRED", confirmedAt: null });
    expect(run(80, 6, { isConfirmation: true })).toMatchObject({ status: "OK", statusReason: "confirmed_null", confirmStatus: "CONFIRMED" });
  });

  it("réponse partielle (40106) de 85 résultats : n'établit jamais une absence", () => {
    const parsed = serp({ organic: serp().organic.slice(0, 85), resolvedOrganicCount: 85, gotoCount: 0, gotoRatio: 0, pagesCount: 10, statusCode: 40106 });
    const previousOk = { position: 5, checkedAt: PREV_WEEK };
    expect(classifySerpCheck({ parsed, position: null, url: null, previousOk, now: NOW, isConfirmation: true })).toMatchObject({ status: "SUSPECT", statusReason: "truncated_serp", confirmStatus: "EXPIRED" });
    expect(classifySerpCheck({ parsed, position: null, url: null, previousOk, now: NOW })).toMatchObject({ status: "SUSPECT", statusReason: "truncated_serp", confirmStatus: "PENDING" });
  });

  it("salve : un ancien rang au-delà de 50 n'est pas confirmé, sauf mot-clé prioritaire", () => {
    const burst = { droppedToNullCount: 3, previousRankedCount: 5 };
    const previousOk = { position: 72, checkedAt: PREV_WEEK };
    expect(classifySerpCheck({ parsed: serp(), position: null, url: null, previousOk, burst, now: NOW })).toMatchObject({ status: "OK", confirmStatus: "NONE" });
    expect(classifySerpCheck({ parsed: serp(), position: null, url: null, previousOk, burst, isPriority: true, now: NOW })).toMatchObject({ status: "SUSPECT", statusReason: "burst_drop" });
  });

  it("rang précédent : deux semaines comptent, quelle que soit l'heure du passage", () => {
    const previousOk = { position: 3, checkedAt: new Date("2026-10-05T00:10:00Z"), weekStart: "2026-10-05" };
    const run = (now: Date) => classifySerpCheck({ parsed: serp(), position: null, url: null, previousOk, now }).status;
    expect(run(new Date("2026-10-19T00:05:00Z"))).toBe("SUSPECT");
    expect(run(new Date("2026-10-19T00:20:00Z"))).toBe("SUSPECT");
    expect(run(new Date("2026-10-26T00:20:00Z"))).toBe("OK");
  });

  it("ordre des confirmations", () => {
    const tier = (status: string, previousPosition: number | null, isPriority = false) => confirmTier({ status, previousPosition, isPriority });
    expect([tier("SUSPECT", 40, true), tier("SUSPECT", 2), tier("SUSPECT", 9), tier("SUSPECT", 20), tier("ERREUR", 2), tier("SUSPECT", 35), tier("ERREUR", null)]).toEqual([0, 1, 2, 3, 4, 5, 5]);
    expect(tier("SUSPECT", 51)).toBeNull();
    expect(tier("ERREUR", 95)).toBeNull();
    expect(tier("ERREUR", 95, true)).toBe(5);
  });

  it("plafond hebdomadaire par site maxConfirmPerSiteWeek", () => {
    expect(maxConfirmPerSiteWeek(0)).toBe(0);
    expect(maxConfirmPerSiteWeek(1)).toBe(1);
    expect(maxConfirmPerSiteWeek(5)).toBe(1);
    expect(maxConfirmPerSiteWeek(10)).toBe(2);
    expect(maxConfirmPerSiteWeek(50)).toBe(10);
    expect(maxConfirmPerSiteWeek(75)).toBe(15);
    expect(maxConfirmPerSiteWeek(200)).toBe(15);
  });
});
