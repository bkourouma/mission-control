import { describe, expect, it } from "vitest";
import type { DomainRankOverview, IntersectionItem, RankedKeywordItem } from "@/lib/dataforseo/labs-parse";
import { buildDomainView, buildGapData, categorizeGap } from "./competitors-gap";

describe("categorizeGap", () => {
  it.each([
    ["site devant un seul concurrent", 3, [8], ["shared", "strong"]],
    ["site derrière un seul concurrent", 8, [3], ["shared", "weak"]],
    ["égalité de rang : ni fort ni faible", 5, [5], ["shared"]],
    ["site classé, concurrent non classé : unique, pas fort", 5, [null], ["unique"]],
    ["concurrent classé, site non classé", null, [4], ["missing", "untapped"]],
    ["aucun des deux classé", null, [null], []],
    ["aucun concurrent, site classé", 2, [], ["unique"]],
    ["aucun concurrent, site non classé", null, [], []],
    ["plusieurs concurrents tous devant", 20, [3, 9], ["shared", "weak"]],
    ["plusieurs concurrents tous derrière", 2, [3, 9], ["shared", "strong"]],
    ["concurrents de part et d'autre : ni fort ni faible", 5, [2, 9], ["shared"]],
    ["égalité avec un concurrent parmi plusieurs", 5, [5, 9], ["shared"]],
    ["un concurrent non classé = derrière", 5, [9, null], ["strong"]],
    ["un concurrent non classé : pas « faible »", 5, [2, null], []],
    ["site non classé, un concurrent sur deux classé", null, [3, null], ["untapped"]],
    ["site non classé, tous classés", null, [3, 40], ["missing", "untapped"]],
    ["site seul classé face à plusieurs", 12, [null, null], ["unique"]],
  ] as Array<[string, number | null, Array<number | null>, string[]]>)("%s", (_nom, site, concurrents, attendu) => {
    expect(categorizeGap(site, concurrents)).toEqual(attendu);
  });

  it("une position nulle ou ≤ 0 compte comme non classé", () => {
    expect(categorizeGap(0, [3])).toEqual(["missing", "untapped"]);
    expect(categorizeGap(-1, [3])).toEqual(["missing", "untapped"]);
    expect(categorizeGap(4, [0])).toEqual(["unique"]);
    expect(categorizeGap(4, [Number.NaN])).toEqual(["unique"]);
    expect(categorizeGap(null, [0, null])).toEqual([]);
  });
});

const item = (keyword: string, volume: number | null, positions: Record<string, number | null>, extra: Partial<IntersectionItem> = {}): IntersectionItem => ({
  keyword,
  searchVolume: volume,
  difficulty: 30,
  intent: "commercial",
  cpc: 1.2,
  positions,
  ...extra,
});

describe("écart à 6 domaines (site + 5 concurrents)", () => {
  const six = ["a.com", "b.com", "c.com", "d.com", "e.com"];
  it.each([
    ["site devant les cinq", 3, [8, 9, 10, 11, 12], ["shared", "strong"]],
    ["site derrière les cinq", 30, [8, 9, 10, 11, 12], ["shared", "weak"]],
    ["site au milieu : ni fort ni faible", 10, [3, 4, 20, 30, 40], ["shared"]],
    ["site non classé, un seul concurrent classé sur cinq", null, [null, null, 7, null, null], ["untapped"]],
    ["site non classé, les cinq classés", null, [1, 2, 3, 4, 5], ["missing", "untapped"]],
    ["site seul classé face à cinq", 12, [null, null, null, null, null], ["unique"]],
    ["aucun classé", null, [null, null, null, null, null], []],
  ] as Array<[string, number | null, Array<number | null>, string[]]>)("%s", (_nom, site, concurrents, attendu) => {
    expect(categorizeGap(site, concurrents)).toEqual(attendu);
  });

  it("buildGapData : six colonnes de position, compteurs cohérents", () => {
    const positions = (site: number | null, ...others: Array<number | null>) =>
      Object.fromEntries([["site.com", site], ...six.map((d, i) => [d, others[i] ?? null])]) as Record<string, number | null>;
    const data = buildGapData(
      [item("un", 500, positions(2, 5, 6, 7, 8, 9)), item("deux", 400, positions(null, 3, null, null, null, null)), item("trois", 300, positions(4, null, null, null, null, null))],
      { site: "site.com", competitors: six, limit: 500, total: 3 },
    );
    expect(data.competitors).toEqual(six);
    expect(Object.keys(data.rows[0]!.positions)).toEqual(["site.com", ...six]);
    expect(data.counts).toEqual({ shared: 1, missing: 0, weak: 0, strong: 1, untapped: 1, unique: 1 });
  });
});

describe("buildGapData", () => {
  const opts = { site: "https://WWW.Site.com", competitors: ["a.com", "B.com"], limit: 500, total: 1234 };

  it("positions par domaine normalisé, catégories, compteurs et tri (volume décroissant puis mot-clé)", () => {
    const data = buildGapData(
      [
        item("zèbre", 100, { "site.com": 4, "a.com": 9, "b.com": 12 }),
        item("abeille", 100, { "site.com": null, "a.com": 3, "b.com": 8 }),
        item("gros volume", 9000, { "site.com": 20, "a.com": null, "b.com": null }),
        item("sans volume", null, { "site.com": 1, "a.com": 2, "b.com": 3 }),
        item("fantôme", 5000, { "site.com": null, "a.com": null, "b.com": 0 }),
      ],
      opts,
    );
    expect(data.site).toBe("site.com");
    expect(data.competitors).toEqual(["a.com", "b.com"]);
    expect(data.limit).toBe(500);
    expect(data.total).toBe(1234);
    expect(data.returned).toBe(4);
    expect(data.rows.map((r) => r.keyword)).toEqual(["gros volume", "abeille", "zèbre", "sans volume"]);
    expect(data.rows[1]).toMatchObject({
      positions: { "site.com": null, "a.com": 3, "b.com": 8 },
      categories: ["missing", "untapped"],
      volume: 100,
      difficulty: 30,
      intent: "commercial",
      cpc: 1.2,
    });
    expect(data.counts).toEqual({ shared: 2, missing: 1, weak: 0, strong: 2, untapped: 1, unique: 1 });
  });

  it("un domaine absent d'un item = non classé", () => {
    const data = buildGapData([item("x", 10, { "site.com": 2 })], opts);
    expect(data.rows[0]!.positions).toEqual({ "site.com": 2, "a.com": null, "b.com": null });
    expect(data.rows[0]!.categories).toEqual(["unique"]);
  });

  it("aucune donnée : lignes vides, compteurs à 0, total inconnu conservé à null", () => {
    const data = buildGapData([], { ...opts, total: null });
    expect(data.rows).toEqual([]);
    expect(data.returned).toBe(0);
    expect(data.total).toBeNull();
    expect(data.counts).toEqual({ shared: 0, missing: 0, weak: 0, strong: 0, untapped: 0, unique: 0 });
  });

  it("valeurs non finies : null, jamais NaN", () => {
    const data = buildGapData([item("x", Number.NaN, { "site.com": 1 }, { cpc: Number.POSITIVE_INFINITY, difficulty: null })], { ...opts, total: Number.NaN });
    expect(data.rows[0]).toMatchObject({ volume: null, cpc: null, difficulty: null });
    expect(data.total).toBeNull();
  });
});

const overview: DomainRankOverview = {
  target: "exemple.com",
  organic: {
    count: 120,
    etv: 345.6,
    estimatedPaidTrafficCost: 78.9,
    buckets: { top3: 5, "4-10": 10, "11-20": null, "21-50": 12, "51-100": 7 },
  },
  paid: { count: 0, etv: 0 },
};

const kw = (keyword: string, extra: Partial<RankedKeywordItem> = {}): RankedKeywordItem => ({
  keyword,
  position: 5,
  url: "https://exemple.com/a",
  searchVolume: 100,
  cpc: 0.5,
  difficulty: 40,
  intent: "commercial",
  etv: 10,
  ...extra,
});

describe("buildDomainView", () => {
  it("données vides : cinq tranches à 0, le reste à null ou vide, jamais NaN", () => {
    const v = buildDomainView(null, null, "https://WWW.Exemple.com/");
    expect(v.domain).toBe("exemple.com");
    expect(v.buckets.map((b) => [b.id, b.count])).toEqual([
      ["top3", 0],
      ["4-10", 0],
      ["11-20", 0],
      ["21-50", 0],
      ["51-100", 0],
    ]);
    expect(v).toMatchObject({ organicKeywords: null, estimatedTraffic: null, trafficValueUsd: null, keywordTotal: null, analyzedKeywords: 0, intents: [], topPages: [], topKeywords: [] });
    expect(JSON.stringify(v)).not.toContain("NaN");
  });

  it("vue d'ensemble seule : tranches inconnues à 0", () => {
    const v = buildDomainView(overview, null, "exemple.com");
    expect(v.organicKeywords).toBe(120);
    expect(v.estimatedTraffic).toBe(345.6);
    expect(v.trafficValueUsd).toBe(78.9);
    expect(v.buckets.map((b) => b.count)).toEqual([5, 10, 0, 12, 7]);
    expect(v.buckets[0]!.label).toBe("Top 3");
  });

  it("intentions : comptage, parts sur l'échantillon, trafic, « Non renseignée »", () => {
    const v = buildDomainView(
      null,
      {
        total: 900,
        items: [
          kw("a", { intent: "commercial", etv: 10 }),
          kw("b", { intent: "commercial", etv: 5 }),
          kw("c", { intent: "informational", etv: 1 }),
          kw("d", { intent: null, etv: null }),
        ],
      },
      "exemple.com",
    );
    expect(v.analyzedKeywords).toBe(4);
    expect(v.keywordTotal).toBe(900);
    expect(v.intents).toEqual([
      { intent: "commercial", label: "Commerciale", keywords: 2, share: 0.5, traffic: 15 },
      { intent: "informational", label: "Informationnelle", keywords: 1, share: 0.25, traffic: 1 },
      { intent: "unknown", label: "Non renseignée", keywords: 1, share: 0.25, traffic: 0 },
    ]);
  });

  it("pages : regroupement par URL, meilleure position, tri trafic, URL nulle ignorée", () => {
    const v = buildDomainView(
      null,
      {
        total: 4,
        items: [
          kw("a", { url: "https://exemple.com/p1", position: 8, etv: 4 }),
          kw("b", { url: "https://exemple.com/p1", position: 2, etv: 6 }),
          kw("c", { url: "https://exemple.com/p2", position: null, etv: 50 }),
          kw("d", { url: null, etv: 999 }),
        ],
      },
      "exemple.com",
    );
    expect(v.topPages).toEqual([
      { url: "https://exemple.com/p2", keywords: 1, traffic: 50, bestPosition: null },
      { url: "https://exemple.com/p1", keywords: 2, traffic: 10, bestPosition: 2 },
    ]);
  });

  it("limites : 20 pages et 50 mots-clés au plus, mots-clés triés par trafic décroissant", () => {
    const items = Array.from({ length: 80 }, (_, i) => kw(`mot ${String(i).padStart(2, "0")}`, { url: `https://exemple.com/p${i}`, etv: i }));
    const v = buildDomainView(null, { total: 80, items }, "exemple.com");
    expect(v.topPages).toHaveLength(20);
    expect(v.topPages[0]!.url).toBe("https://exemple.com/p79");
    expect(v.topKeywords).toHaveLength(50);
    expect(v.topKeywords[0]).toMatchObject({ keyword: "mot 79", traffic: 79 });
    expect(v.topKeywords[49]!.traffic).toBe(30);
  });

  it("trafic inconnu en dernier, position invalide = null", () => {
    const v = buildDomainView(null, { total: 2, items: [kw("a", { etv: null, position: 0 }), kw("b", { etv: 3 })] }, "exemple.com");
    expect(v.topKeywords.map((k) => k.keyword)).toEqual(["b", "a"]);
    expect(v.topKeywords[1]).toMatchObject({ position: null, traffic: null });
  });
});
