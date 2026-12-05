import { describe, expect, it } from "vitest";
import { envelope, makeClient, mockTransport, okTask } from "./test-helpers";

describe("labs.domainRankOverview", () => {
  it("regroupe les positions en tranches et lit trafic et valeur", async () => {
    const t = mockTransport(() =>
      envelope([
        okTask(
          [
            {
              target: "exemple.com",
              items: [
                {
                  se_type: "google",
                  metrics: {
                    organic: {
                      count: 120,
                      etv: 345.6,
                      estimated_paid_traffic_cost: 78.9,
                      pos_1: 2,
                      pos_2_3: 3,
                      pos_4_10: 10,
                      pos_11_20: 20,
                      pos_21_30: 5,
                      pos_31_40: 4,
                      pos_41_50: 3,
                      pos_51_60: 1,
                      pos_61_70: 2,
                      pos_91_100: 4,
                    },
                    paid: { count: 0, etv: 0 },
                  },
                },
              ],
            },
          ],
          { id: "labs-1", cost: 0.0121 },
        ),
      ]),
    );
    const { client, ledger } = makeClient(t);
    const res = await client.labs.domainRankOverview({ target: "https://WWW.exemple.com/", locationCode: 2384, languageCode: "fr" });
    expect(t.calls[0]).toMatchObject({ method: "POST", path: "/dataforseo_labs/google/domain_rank_overview/live" });
    expect(t.calls[0]!.body).toEqual([{ target: "exemple.com", location_code: 2384, language_code: "fr" }]);
    expect(res.organic).toEqual({
      count: 120,
      etv: 345.6,
      estimatedPaidTrafficCost: 78.9,
      buckets: { top3: 5, "4-10": 10, "11-20": 20, "21-50": 12, "51-100": 7 },
    });
    expect(res.target).toBe("exemple.com");
    expect(ledger.entries).toEqual([expect.objectContaining({ service: "labs_domain_rank_overview", costUsd: 0.0121, taskId: "labs-1" })]);
  });

  it("domaine sans données : champs nuls, pas d'erreur", async () => {
    const t = mockTransport(() => envelope([okTask([{ target: "x.com", items: null }])]));
    const { client } = makeClient(t);
    const res = await client.labs.domainRankOverview({ target: "x.com", locationCode: 2384, languageCode: "fr" });
    expect(res.organic.count).toBeNull();
    expect(res.organic.buckets.top3).toBeNull();
  });
});

const kd = (keyword: string, volume: number, extra: Record<string, unknown> = {}) => ({
  keyword,
  keyword_info: { search_volume: volume, cpc: 0.5, competition: 0.3 },
  keyword_properties: { keyword_difficulty: 42 },
  search_intent_info: { main_intent: "commercial" },
  ...extra,
});

describe("labs.rankedKeywords", () => {
  it("parse les mots-clés classés", async () => {
    const t = mockTransport(() =>
      envelope([
        okTask([
          {
            total_count: 321,
            items: [
              { keyword_data: kd("agence web", 900), ranked_serp_element: { serp_item: { rank_group: 3, url: "https://exemple.com/a", etv: 12.5 } } },
              { keyword_data: { keyword: "sans infos" }, ranked_serp_element: {} },
              { keyword_data: null },
            ],
          },
        ]),
      ]),
    );
    const { client } = makeClient(t);
    const res = await client.labs.rankedKeywords({ target: "exemple.com", locationCode: 2384, languageCode: "fr", limit: 50, orderBy: ["ranked_serp_element.serp_item.etv,desc"] });
    expect(t.calls[0]!.body).toEqual([
      { target: "exemple.com", location_code: 2384, language_code: "fr", limit: 50, offset: 0, order_by: ["ranked_serp_element.serp_item.etv,desc"] },
    ]);
    expect(res.total).toBe(321);
    expect(res.items).toEqual([
      { keyword: "agence web", position: 3, url: "https://exemple.com/a", searchVolume: 900, cpc: 0.5, difficulty: 42, intent: "commercial", etv: 12.5 },
      { keyword: "sans infos", position: null, url: null, searchVolume: null, cpc: null, difficulty: null, intent: null, etv: null },
    ]);
  });
});

describe("labs.domainIntersection", () => {
  it("envoie target1 / target2 et intersections (documentation v3), lit first/second_domain_serp_element", async () => {
    const t = mockTransport(() =>
      envelope([
        okTask([
          {
            total_count: 2,
            items: [
              { keyword_data: kd("seo abidjan", 100), first_domain_serp_element: { rank_group: 5 }, second_domain_serp_element: { rank_group: 2 } },
              { keyword_data: kd("seo ci", 50), first_domain_serp_element: { rank_group: 7 }, second_domain_serp_element: null },
            ],
          },
        ]),
      ]),
    );
    const { client } = makeClient(t);
    const res = await client.labs.domainIntersection({ targets: ["https://www.exemple.com", "concurrent.com"], locationCode: 2384, languageCode: "fr" });
    expect(t.calls[0]!.path).toBe("/dataforseo_labs/google/domain_intersection/live");
    expect(t.calls[0]!.body).toEqual([
      { target1: "exemple.com", target2: "concurrent.com", location_code: 2384, language_code: "fr", intersections: true, limit: 100, offset: 0 },
    ]);
    expect(res.total).toBe(2);
    expect(res.items[0]).toMatchObject({
      keyword: "seo abidjan",
      searchVolume: 100,
      difficulty: 42,
      intent: "commercial",
      cpc: 0.5,
      positions: { "exemple.com": 5, "concurrent.com": 2 },
    });
    expect(res.items[1]!.positions).toEqual({ "exemple.com": 7, "concurrent.com": null });
  });

  it("intersections: false = mots-clés du premier domaine absents du second", async () => {
    const t = mockTransport(() => envelope([okTask([{ total_count: 0, items: [] }])]));
    const { client } = makeClient(t);
    await client.labs.domainIntersection({ targets: ["a.com", "b.com"], locationCode: 2384, languageCode: "fr", intersections: false });
    expect(t.calls[0]!.body).toMatchObject([{ target1: "a.com", target2: "b.com", intersections: false }]);
  });

  it("refuse autre chose que deux domaines distincts, et le mode « union », sans rien envoyer", async () => {
    const t = mockTransport(() => envelope([]));
    const { client } = makeClient(t);
    for (const targets of [["a.com"], ["a.com", "www.a.com"], ["a.com", "b.com", "c.com"]]) {
      await expect(client.labs.domainIntersection({ targets, locationCode: 1, languageCode: "fr" })).rejects.toMatchObject({ code: "invalid_param" });
    }
    await expect(client.labs.domainIntersection({ targets: ["a.com", "b.com"], locationCode: 1, languageCode: "fr", mode: "union" })).rejects.toMatchObject({
      code: "invalid_param",
      message: expect.stringContaining("union"),
    });
    expect(t.calls).toHaveLength(0);
  });
});

describe("labs.rankedKeywords : types de résultats", () => {
  it("envoie item_types seulement s'il est demandé", async () => {
    const t = mockTransport(() => envelope([okTask([{ total_count: 0, items: [] }])]));
    const { client } = makeClient(t);
    await client.labs.rankedKeywords({ target: "ecoledigitale.allianceconsultants.net", locationCode: 2384, languageCode: "fr", limit: 500, itemTypes: ["organic"] });
    await client.labs.rankedKeywords({ target: "a.com", locationCode: 2384, languageCode: "fr" });
    expect(t.calls[0]!.body).toEqual([
      { target: "ecoledigitale.allianceconsultants.net", location_code: 2384, language_code: "fr", limit: 500, offset: 0, item_types: ["organic"] },
    ]);
    expect((t.calls[1]!.body as Array<Record<string, unknown>>)[0]).not.toHaveProperty("item_types");
  });
});

describe("keywords.overview", () => {
  it("métriques alignées sur la demande, tendance triée du plus ancien au plus récent", async () => {
    const months = Array.from({ length: 14 }, (_, i) => {
      const idx = 13 - i; // plus récent d'abord, comme l'API
      const total = 2025 * 12 + 9 + idx; // novembre 2025 + idx (0-indexé)
      return { year: Math.floor(total / 12), month: (total % 12) + 1, search_volume: 100 + idx };
    });
    const t = mockTransport(() =>
      envelope([
        okTask([
          {
            items: [
              { ...kd("Agence Web", 1000), keyword_info: { search_volume: 1000, cpc: 1.2, competition: 0.7, monthly_searches: months } },
              null,
            ],
          },
        ]),
      ]),
    );
    const { client } = makeClient(t);
    const res = await client.keywords.overview({ keywords: ["agence web", "inconnu"], locationCode: 2384, languageCode: "fr" });
    expect(t.calls[0]!.body).toEqual([{ keywords: ["agence web", "inconnu"], location_code: 2384, language_code: "fr" }]);
    expect(res).toHaveLength(2);
    expect(res[0]).toMatchObject({ query: "agence web", volume: 1000, difficulty: 42, intent: "commercial", cpc: 1.2, competition: 0.7 });
    expect(res[0]!.trend).toHaveLength(12);
    expect(res[0]!.trend[0]).toBe(102);
    expect(res[0]!.trend[11]).toBe(113);
    expect(res[1]).toEqual({ query: "inconnu", volume: null, difficulty: null, intent: null, cpc: null, competition: null, trend: [] });
  });

  it("lots de 700 mots-clés, une ligne de dépense par requête", async () => {
    const t = mockTransport(() => envelope([okTask([{ items: [] }], { cost: 0.1 })]));
    const { client, ledger } = makeClient(t);
    const keywords = Array.from({ length: 1500 }, (_, i) => `mot ${i}`);
    const res = await client.keywords.overview({ keywords, locationCode: 2384, languageCode: "fr" });
    expect(t.calls.map((c) => ((c.body as Array<{ keywords: string[] }>)[0]!.keywords.length))).toEqual([700, 700, 100]);
    expect(res).toHaveLength(1500);
    expect(ledger.entries).toHaveLength(3);
    expect(res.every((r) => r.volume === null)).toBe(true);
  });

  it("intention ou concurrence hors valeurs connues -> null", async () => {
    const t = mockTransport(() =>
      envelope([okTask([{ items: [{ keyword: "a", keyword_info: { competition: 5 }, search_intent_info: { main_intent: "autre" } }] }])]),
    );
    const { client } = makeClient(t);
    const [r] = await client.keywords.overview({ keywords: ["a"], locationCode: 1, languageCode: "fr" });
    expect(r).toMatchObject({ intent: null, competition: null });
  });
});
