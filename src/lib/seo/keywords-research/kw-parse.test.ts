import { describe, expect, it } from "vitest";
import { BULK_TRAFFIC_RESULT, BULK_TRAFFIC_URLS } from "./fixtures/bulk-traffic";
import { OVERVIEW_EMPTY_ITEM, OVERVIEW_NO_ITEM, OVERVIEW_RESULT } from "./fixtures/overview";
import { RANKED_NO_TOTAL, RANKED_RESULT } from "./fixtures/ranked";
import { SERP_PARTIAL, SERP_RESULT } from "./fixtures/serp";
import { parseOverviewResult, parsePageMetrics, parseRankedCount, parseSerpTop10 } from "./kw-parse";

const PLACE = { locationCode: 2250, languageCode: "fr" };
const NOW = new Date("2026-10-22T08:30:00Z");
const JUNK: unknown[] = [undefined, null, 42, "texte", [], {}, { items: "x" }, { items: [null, 3, "a"] }];

describe("parseOverviewResult", () => {
  const o = parseOverviewResult(OVERVIEW_RESULT, "  Logiciel   FACTURATION ", PLACE, NOW);

  it("lit les chiffres de la fiche", () => {
    expect(o).toMatchObject({
      query: "logiciel facturation",
      locationCode: 2250,
      languageCode: "fr",
      volume: 1900,
      globalVolume: 5400,
      difficulty: 54,
      difficultyLevel: "hard",
      intent: "commercial",
      cpc: 4.25,
      competition: 0.62,
      trafficPotential: null,
      parentTopic: "facturation",
      collectedAt: "2026-10-22T08:30:00.000Z",
    });
  });

  it("trie la tendance, garde les 12 derniers mois et laisse null le mois sans volume", () => {
    // 14 mois fournis (2025-09 à 2026-10) : les deux plus anciens sont écartés.
    expect(o.trend).toEqual([1600, 1700, 1750, null, 1800, 1900, 2000, 2100, 2200, 2300, 2400, 2500]);
  });

  it("reconnaît les éléments de la page, sans doublon, dans l'ordre de SERP_FEATURES", () => {
    expect(o.serpFeatures).toEqual(["ai_overview", "featured_snippet", "people_also_ask", "images", "video"]);
  });

  it("rend nul tout ce qui manque", () => {
    const e = parseOverviewResult(OVERVIEW_EMPTY_ITEM, "Mot Rare", PLACE, NOW);
    expect(e).toMatchObject({
      query: "mot rare",
      volume: null,
      globalVolume: null,
      difficulty: null,
      difficultyLevel: null,
      intent: null,
      cpc: null,
      competition: null,
      trafficPotential: null,
      parentTopic: null,
    });
    expect(e.trend).toEqual([]);
    expect(e.serpFeatures).toEqual([]);
  });

  it("ignore une concurrence hors de 0 à 1 et une intention inconnue", () => {
    const r = { items: [{ keyword_info: { competition: 7 }, search_intent_info: { main_intent: "autre" } }] };
    const e = parseOverviewResult(r, "x", PLACE, NOW);
    expect(e.competition).toBeNull();
    expect(e.intent).toBeNull();
  });

  it("ne lève jamais d'exception", () => {
    for (const junk of [...JUNK, OVERVIEW_NO_ITEM]) {
      const e = parseOverviewResult(junk, "x", PLACE, NOW);
      expect(e.volume).toBeNull();
      expect(e.trend).toEqual([]);
    }
  });
});

describe("parseSerpTop10", () => {
  it("garde les 10 premiers résultats naturels triés, domaine normalisé", () => {
    const rows = parseSerpTop10(SERP_RESULT);
    expect(rows).toHaveLength(10);
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rows[0]).toEqual({
      position: 1,
      url: "https://www.Exemple-A.com/a/",
      domain: "exemple-a.com",
      title: "Premier",
      estimatedTraffic: null,
      keywordsCount: null,
    });
    expect(rows[2]?.domain).toBe("exemple-c.fr");
  });

  it("rend nul une url ou un titre absent", () => {
    expect(parseSerpTop10(SERP_PARTIAL)).toEqual([
      { position: 1, url: null, domain: "exemple-a.com", title: null, estimatedTraffic: null, keywordsCount: null },
    ]);
  });

  it("résout le vrai domaine derrière google.com/goto via breadcrumb ou website_name", () => {
    const raw = {
      items: [
        {
          type: "organic",
          rank_group: 1,
          domain: "google.com",
          url: "https://www.google.com/goto?url=CAESnwEBxCJF",
          breadcrumb: "https://immotopia.cloud › logiciel-immobilier-cote-divoire",
          title: "Logiciel agence immobilière Abidjan 2026 : prix et gains",
        },
      ],
    };
    const rows = parseSerpTop10(raw);
    expect(rows).toEqual([
      {
        position: 1,
        url: "https://www.google.com/goto?url=CAESnwEBxCJF",
        domain: "immotopia.cloud",
        title: "Logiciel agence immobilière Abidjan 2026 : prix et gains",
        estimatedTraffic: null,
        keywordsCount: null,
      },
    ]);
  });

  it("ne lève jamais d'exception", () => {
    for (const junk of JUNK) expect(parseSerpTop10(junk)).toEqual([]);
  });
});

describe("parsePageMetrics", () => {
  it("aligne la sortie sur les urls et rapproche sans tenir compte du « / » final ni de la casse du domaine", () => {
    const m = parsePageMetrics(BULK_TRAFFIC_RESULT, BULK_TRAFFIC_URLS);
    expect(m).toEqual([
      { url: BULK_TRAFFIC_URLS[0], estimatedTraffic: 1234.5, keywordsCount: 87 },
      { url: BULK_TRAFFIC_URLS[1], estimatedTraffic: 0, keywordsCount: 3 },
      { url: BULK_TRAFFIC_URLS[2], estimatedTraffic: null, keywordsCount: null },
    ]);
  });

  it("garde la longueur et l'ordre des urls, même sans donnée", () => {
    for (const junk of JUNK) {
      expect(parsePageMetrics(junk, ["https://a.fr/x", "https://b.fr/"])).toEqual([
        { url: "https://a.fr/x", estimatedTraffic: null, keywordsCount: null },
        { url: "https://b.fr/", estimatedTraffic: null, keywordsCount: null },
      ]);
    }
    expect(parsePageMetrics({}, [])).toEqual([]);
  });

  it("distingue deux chemins différents", () => {
    const r = { items: [{ target: "https://a.fr/x", metrics: { organic: { etv: 5, count: 1 } } }] };
    expect(parsePageMetrics(r, ["https://a.fr/y"])[0]?.estimatedTraffic).toBeNull();
  });
});

describe("parseRankedCount", () => {
  it("lit total_count", () => {
    expect(parseRankedCount(RANKED_RESULT)).toBe(342);
  });
  it("rend null sans total ou sur une réponse illisible", () => {
    expect(parseRankedCount(RANKED_NO_TOTAL)).toBeNull();
    for (const junk of JUNK) expect(parseRankedCount(junk)).toBeNull();
  });
  it("garde un total à zéro", () => {
    expect(parseRankedCount({ total_count: 0 })).toBe(0);
  });
});
