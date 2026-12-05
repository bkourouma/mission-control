import { describe, expect, it, vi } from "vitest";

// Ces tests restent purs : aucune base ne doit s'ouvrir.
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { MAX_CANDIDATES_PER_RULE } from "@/lib/seo/actions/idea-candidate";
import {
  cannibalizationGscIdeas,
  cannibalizationRanksIdeas,
  gscWindow,
  lowCtrIdeas,
  SERP_GAP_EXCLUDED_FEATURES,
  serpFeatureGapIdeas,
  strikingDistanceIdeas,
  strikingGain,
  type QueryPageStat,
  type QueryStat,
  type SerpKeywordCheck,
} from "@/lib/seo/actions/generators-search";
import { parseIdeaRationale } from "@/lib/seo/actions/types";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { pageScopeRule } from "@/lib/seo/scope-filter";
import type { CannibalizationView, CannibalizedKeyword } from "@/lib/seo/rank-metrics-types";

const NOW = new Date("2026-10-21T12:00:00Z");

const stat = (query: string, impressions: number, position: number, clicks = 0): QueryStat => ({
  query,
  impressions,
  position,
  clicks,
  ctr: impressions > 0 ? clicks / impressions : 0,
});

/** Une candidate doit survivre à l'aller-retour JSON du contrat. */
function expectReadable(c: { rationale: Record<string, unknown> }) {
  expect(parseIdeaRationale(JSON.stringify(c.rationale))).toEqual(c.rationale);
}

describe("gscWindow", () => {
  it("28 jours complets se terminant 2 jours avant aujourd'hui", () => {
    expect(gscWindow(NOW)).toEqual({ from: "2026-09-22", to: "2026-10-19" });
  });

  it("non-régression : sans dernier jour connu ou avec des données à jour, fenêtre théorique inchangée", () => {
    for (const latest of [undefined, null, "2026-10-19", "2026-10-20"]) expect(gscWindow(NOW, latest)).toEqual({ from: "2026-09-22", to: "2026-10-19" });
  });

  it("Google en retard de 2 jours : la fenêtre finit au dernier jour livré et garde 28 jours", () => {
    expect(gscWindow(NOW, "2026-10-17")).toEqual({ from: "2026-09-20", to: "2026-10-17" });
  });

  it("données arrêtées depuis 10 jours : fenêtre théorique inchangée (aucune comparaison dans ces règles)", () => {
    expect(gscWindow(NOW, "2026-10-09")).toEqual({ from: "2026-09-22", to: "2026-10-19" });
  });
});

describe("strikingDistanceIdeas", () => {
  it("aucune donnée : liste vide", () => {
    expect(strikingDistanceIdeas([])).toEqual([]);
  });

  it("bornes : positions 4 et 20 incluses, 3,9 et 20,1 exclues ; 50 impressions incluses, 49 exclues", () => {
    const out = strikingDistanceIdeas([
      stat("p4", 50, 4),
      stat("p20", 50, 20),
      stat("p3", 500, 3),
      stat("p3,9", 500, 3.9),
      stat("p21", 500, 21),
      stat("p20,1", 500, 20.1),
      stat("peu", 49, 8),
    ]);
    expect(out.map((c) => c.subject).sort()).toEqual(["p20", "p4"]);
  });

  it("rationale : chiffres, gain = impressions × (CTR position 3 − CTR actuel), page principale", () => {
    const [c] = strikingDistanceIdeas([stat("audit seo", 1000, 8.26, 20)], new Map([["audit seo", "https://x.test/audit"]]));
    const gain = 1000 * (ctrAt(3) - 0.02);
    expect(c).toMatchObject({ type: "strategy", source: "gsc", rule: "striking-distance", subject: "audit seo", keyword: "audit seo", page: "https://x.test/audit" });
    expect(c.rationale).toMatchObject({ position_moyenne: 8.26, impressions: 1000, clics: 20, ctr_pct: 2, gain_clics_estime: Math.round(gain * 100) / 100 });
    expect(c.title).toContain("audit seo");
    expectReadable(c);
  });

  it("page inconnue : null", () => {
    expect(strikingDistanceIdeas([stat("a", 100, 8)])[0].page).toBeNull();
  });

  it("gain jamais négatif : CTR supérieur à celui de la position 3", () => {
    expect(strikingGain(100, 0.5)).toBe(0);
    const [c] = strikingDistanceIdeas([stat("a", 100, 8, 60)]);
    expect(c.rationale.gain_clics_estime).toBe(0);
  });

  it("impressions sans clic : CTR nul, pas de division par zéro", () => {
    const [c] = strikingDistanceIdeas([{ query: "a", impressions: 100, clicks: 0, ctr: Number.NaN, position: 8 }]);
    expect(c.rationale.ctr_pct).toBe(0);
  });

  it("priorités : haute (500 impressions et position 10, ou gain 100), moyenne (150 impressions), basse", () => {
    // CTR attendu en position 3 : 0,10 ; gain = impressions × 0,10 sans clic
    const by = Object.fromEntries(
      strikingDistanceIdeas([
        stat("h-seuil", 500, 10), // 500 impressions et position 10 : haute
        stat("m-pos11", 500, 11), // position 11 et gain 50 : moyenne
        stat("h-gain", 1000, 15), // gain 100 (seuil exact) : haute
        stat("m-gain", 999, 15), // gain 99,9 : moyenne
        stat("m-150", 150, 12), // 150 impressions : moyenne
        stat("b", 149, 12), // 149 impressions, gain 14,9 : basse
      ]).map((c) => [c.subject, c.priority]),
    );
    expect(by).toEqual({ "h-seuil": "high", "m-pos11": "medium", "h-gain": "high", "m-gain": "medium", "m-150": "medium", b: "low" });
  });

  it("500 impressions en position 10,6 : moyenne ; 499 impressions en position 10 : moyenne", () => {
    expect(strikingDistanceIdeas([stat("a", 500, 10.6)])[0].priority).toBe("medium");
    expect(strikingDistanceIdeas([stat("a", 499, 10)])[0].priority).toBe("medium");
  });

  it("tri par gain décroissant puis plafond", () => {
    const stats = Array.from({ length: 40 }, (_, i) => stat(`q${String(i).padStart(2, "0")}`, 100 + i * 10, 9));
    const out = strikingDistanceIdeas(stats);
    expect(out).toHaveLength(MAX_CANDIDATES_PER_RULE);
    const gains = out.map((c) => c.rationale.gain_clics_estime as number);
    // au sein d'une même priorité, l'ordre est celui du gain décroissant
    for (const p of ["high", "medium", "low"] as const) {
      const g = out.filter((c) => c.priority === p).map((c) => c.rationale.gain_clics_estime as number);
      expect(g).toEqual([...g].sort((a, b) => b - a));
    }
    expect(gains[0]).toBeGreaterThanOrEqual(gains[gains.length - 1]);
  });

  it("ignore une requête vide", () => {
    expect(strikingDistanceIdeas([stat("  ", 500, 8)])).toEqual([]);
  });
});

describe("lowCtrIdeas", () => {
  it("aucune donnée : liste vide", () => {
    expect(lowCtrIdeas([])).toEqual([]);
  });

  it("seuils exacts : CTR strictement sous 50 % du CTR attendu ; 200 impressions incluses ; position 20 incluse, 21 exclue", () => {
    // position 5 : CTR attendu 0,05 -> seuil 0,025 ; 200 impressions -> 5 clics = 0,025 (non strictement inférieur)
    const out = lowCtrIdeas([
      stat("egal", 200, 5, 5),
      stat("sous", 200, 5, 4),
      stat("peu-imp", 199, 5, 0),
      stat("p20", 2000, 20, 0),
      stat("p21", 2000, 21, 0),
    ]);
    expect(out.map((c) => c.subject).sort()).toEqual(["p20", "sous"]);
  });

  it("CTR sans impressions : jamais retenu", () => {
    expect(lowCtrIdeas([{ query: "a", impressions: 0, clicks: 0, ctr: 0, position: 3 }])).toEqual([]);
  });

  it("position hors table (< 0,5) : CTR attendu nul, rien", () => {
    expect(lowCtrIdeas([stat("a", 1000, 0.2, 0)])).toEqual([]);
  });

  it("rationale : position, impressions, CTR réel et attendu, ratio, clics manquants ; titre sur le titre et la description", () => {
    const [c] = lowCtrIdeas([stat("marque", 1000, 2.4, 10)], new Map([["marque", "https://x.test/"]]));
    // position arrondie 2 -> CTR attendu 0,15 ; manquants = 150 − 10 = 140
    expect(c.rationale).toMatchObject({ position_moyenne: 2.4, impressions: 1000, clics: 10, ctr_pct: 1, ctr_attendu_pct: 15, ratio_pct: 6.67, clics_manquants: 140 });
    expect(c).toMatchObject({ rule: "low-ctr", type: "strategy", source: "gsc", subject: "marque", page: "https://x.test/", priority: "high" });
    expect(c.title).toMatch(/titre et la description/);
    expectReadable(c);
  });

  it("priorités : 50 clics manquants = haute, 15 = moyenne, moins = basse", () => {
    // position 10 : CTR attendu 0,018. Impressions N, 0 clic : manquants = N × 0,018
    const by = Object.fromEntries(
      lowCtrIdeas([
        stat("h", 2778, 10, 0), // 50,004
        stat("h-", 2700, 10, 0), // 48,6 -> moyenne
        stat("m", 834, 10, 0), // 15,012
        stat("l", 800, 10, 0), // 14,4
      ]).map((c) => [c.subject, c.priority]),
    );
    expect(by).toEqual({ h: "high", "h-": "medium", m: "medium", l: "low" });
  });

  it("tri par clics manquants décroissants (même priorité) et plafond", () => {
    const stats = Array.from({ length: 40 }, (_, i) => stat(`q${String(i).padStart(2, "0")}`, 300 + i * 20, 4, 0));
    const out = lowCtrIdeas(stats);
    expect(out).toHaveLength(MAX_CANDIDATES_PER_RULE);
    const missing = out.map((c) => c.rationale.clics_manquants as number);
    expect(missing).toEqual([...missing].sort((a, b) => b - a));
  });
});

describe("cannibalizationGscIdeas", () => {
  const row = (query: string, page: string, impressions: number, position = 6): QueryPageStat => ({
    query,
    page,
    impressions,
    clicks: 0,
    positionSum: position * impressions,
  });

  it("aucune donnée : liste vide", () => {
    expect(cannibalizationGscIdeas([])).toEqual([]);
  });

  it("une seule page significative : rien", () => {
    expect(cannibalizationGscIdeas([row("q", "https://x.test/a", 500), row("q", "https://x.test/b", 90)])).toEqual([]); // b : 15 % < 20 %
  });

  it("moins de 100 impressions au total : rien ; exactement 100 : retenue", () => {
    expect(cannibalizationGscIdeas([row("q", "a", 50), row("q", "b", 49)])).toEqual([]);
    expect(cannibalizationGscIdeas([row("q", "a", 50), row("q", "b", 50)])).toHaveLength(1);
  });

  it("seuil de 10 impressions par page : une page à 9 impressions ne compte pas", () => {
    // total 100, b = 9 impressions (9 %) : non significative de toute façon ; test de la borne avec un total faible n'est pas atteignable
    expect(cannibalizationGscIdeas([row("q", "a", 91), row("q", "b", 9)])).toEqual([]);
  });

  it("part minimale de 20 % : exactement 20 % retenue", () => {
    expect(cannibalizationGscIdeas([row("q", "a", 800), row("q", "b", 200)])).toHaveLength(1);
    expect(cannibalizationGscIdeas([row("q", "a", 801), row("q", "b", 199)])).toEqual([]);
  });

  it("rationale : pages, impressions, trois pages au plus avec leur part, position moyenne pondérée", () => {
    const [c] = cannibalizationGscIdeas([
      row("q", "https://x.test/a", 300, 4),
      row("q", "https://x.test/b", 250, 8),
      row("q", "https://x.test/c", 250, 10),
      row("q", "https://x.test/d", 220, 12),
      row("q", "https://x.test/e", 5, 30),
    ]);
    expect(c.rationale).toMatchObject({
      pages: 4,
      impressions: 1025,
      page_1: "https://x.test/a (29 % des impressions)",
      page_2: "https://x.test/b (24 % des impressions)",
      page_3: "https://x.test/c (24 % des impressions)",
      position_moyenne: 8.28, // (1200 + 2000 + 2500 + 2640 + 150) / 1025
    });
    expect(c.rationale.page_4).toBeUndefined();
    expect(c).toMatchObject({ rule: "cannibalization", source: "gsc", type: "strategy", subject: "q", keyword: "q", page: "https://x.test/a" });
    expectReadable(c);
  });

  it("priorités : haute (1000 impressions, deux pages à 30 %), moyenne (300), basse", () => {
    const by = Object.fromEntries(
      cannibalizationGscIdeas([
        row("haute", "a", 700), row("haute", "b", 300), // 1000 : parts 70 % / 30 %
        row("pas-haute", "a", 710), row("pas-haute", "b", 290), // 29 % < 30 % -> moyenne
        row("moy", "a", 150), row("moy", "b", 150), // 300
        row("bas", "a", 149), row("bas", "b", 150), // 299
      ]).map((c) => [c.subject, c.priority]),
    );
    expect(by).toEqual({ haute: "high", "pas-haute": "medium", moy: "medium", bas: "low" });
  });

  it("tri par impressions décroissantes (à priorité égale) et plafond", () => {
    const rows: QueryPageStat[] = [];
    for (let i = 0; i < 40; i++) {
      rows.push(row(`q${String(i).padStart(2, "0")}`, "a", 100 + i), row(`q${String(i).padStart(2, "0")}`, "b", 100 + i));
    }
    const out = cannibalizationGscIdeas(rows);
    expect(out).toHaveLength(MAX_CANDIDATES_PER_RULE);
    const imp = out.map((c) => c.rationale.impressions as number);
    expect(imp).toEqual([...imp].sort((a, b) => b - a));
  });
});

describe("cannibalizationGscIdeas : portée du site", () => {
  const row = (query: string, page: string, impressions: number): QueryPageStat => ({ query, page, impressions, clicks: 0, positionSum: 6 * impressions });
  const blog = pageScopeRule("SUBFOLDER", "exemple.com/blog");
  const rows = [
    row("q", "https://exemple.com/blog/a", 400),
    row("q", "https://exemple.com/boutique/b", 350), // hors portée
    row("seule", "https://exemple.com/blog/a", 300),
    row("seule", "https://exemple.com/blog/b", 250),
  ];

  it("site sans restriction : résultat inchangé", () => {
    expect(cannibalizationGscIdeas(rows).map((c) => c.subject).sort()).toEqual(["q", "seule"]);
    expect(cannibalizationGscIdeas(rows, null)).toEqual(cannibalizationGscIdeas(rows));
  });

  it("une requête dont les autres pages sont hors portée ne déclenche plus rien", () => {
    const out = cannibalizationGscIdeas(rows, blog);
    expect(out.map((c) => c.subject)).toEqual(["seule"]);
  });

  it("les impressions hors portée ne comptent ni dans le total ni dans les parts", () => {
    const [c] = cannibalizationGscIdeas(rows, blog);
    expect(c.rationale).toMatchObject({ pages: 2, impressions: 550 });
    expect(JSON.stringify(c)).not.toContain("boutique");
  });
});

describe("cannibalizationRanksIdeas", () => {
  const kw = (query: string, volume: number | null, urls: string[]): CannibalizedKeyword => ({
    keywordId: query,
    query,
    volume,
    position: 7,
    targetPage: null,
    urls: urls.map((url, i) => ({ url, bestPosition: 5 + i, lastWeek: "2026-10-12", weeks: 2, current: i === 0 })),
    estimatedTraffic: null,
  });
  const view = (cannibalized: CannibalizedKeyword[]): CannibalizationView => ({ rankedKeywords: 10, cannibalized, healthPct: 50 });

  it("aucune donnée : liste vide", () => {
    expect(cannibalizationRanksIdeas(view([]))).toEqual([]);
  });

  it("source « ranks », page courante, priorité moyenne à partir de 300 recherches, jamais haute", () => {
    const out = cannibalizationRanksIdeas(view([kw("a", 300, ["u1", "u2"]), kw("b", 299, ["u1", "u2"]), kw("c", null, ["u1", "u2"]), kw("d", 50000, ["u1", "u2", "u3", "u4"])]));
    expect(Object.fromEntries(out.map((c) => [c.subject, c.priority]))).toEqual({ a: "medium", b: "low", c: "low", d: "medium" });
    expect(out[0]).toMatchObject({ source: "ranks", rule: "cannibalization", type: "strategy", page: "u1", keyword: "a" });
    const d = out.find((c) => c.subject === "d")!;
    expect(d.rationale.pages).toBe(4);
    expect(d.rationale.page_4).toBeUndefined();
    expectReadable(d);
  });

  it("une seule adresse : ignorée", () => {
    expect(cannibalizationRanksIdeas(view([kw("a", 1000, ["u1"])]))).toEqual([]);
  });
});

describe("serpFeatureGapIdeas", () => {
  const check = (query: string, features: SerpKeywordCheck["features"], own: SerpKeywordCheck["ownFeatures"] = [], volume: number | null = null, weekStart = "2026-10-19"): SerpKeywordCheck => ({
    query,
    weekStart,
    features,
    ownFeatures: own,
    volume,
  });

  it("aucune donnée : liste vide", () => {
    expect(serpFeatureGapIdeas([], NOW)).toEqual([]);
  });

  it("un élément manquant sur un seul mot-clé : rien ; sur 2 : une candidate", () => {
    expect(serpFeatureGapIdeas([check("a", ["video"]), check("b", ["images"])], NOW)).toEqual([]);
    const out = serpFeatureGapIdeas([check("a", ["video"]), check("b", ["video"])], NOW);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "serp_features", source: "serp", rule: "serp-feature-gap", subject: "video", page: null, keyword: null, priority: "low" });
    expect(out[0].title).toContain("Vidéos");
  });

  it("un élément détenu par le site ne compte pas comme manquant", () => {
    const out = serpFeatureGapIdeas([check("a", ["video"], ["video"]), check("b", ["video"]), check("c", ["video"])], NOW);
    expect(out[0].rationale.mots_cles).toBe(2);
    expect(out[0].rationale.exemples).toBe("b, c");
  });

  it("relevés trop anciens : 45 jours exacts retenus (2026-09-06), 46 jours exclus", () => {
    // todayIso(NOW) = 2026-10-21 ; 45 jours avant = 2026-09-06
    const ok = serpFeatureGapIdeas([check("a", ["images"], [], null, "2026-09-06"), check("b", ["images"], [], null, "2026-09-07")], NOW);
    expect(ok).toHaveLength(1);
    const old = serpFeatureGapIdeas([check("a", ["images"], [], null, "2026-09-05"), check("b", ["images"], [], null, "2026-10-19")], NOW);
    expect(old).toEqual([]);
  });

  it("exemples : 3 au plus, les plus gros volumes d'abord ; volume cumulé ; null si aucun volume connu", () => {
    const out = serpFeatureGapIdeas(
      [check("petit", ["featured_snippet"], [], 10), check("grand", ["featured_snippet"], [], 900), check("moyen", ["featured_snippet"], [], 100), check("sans", ["featured_snippet"], [], null)],
      NOW,
    );
    expect(out[0].rationale).toMatchObject({ element: "Extrait optimisé", mots_cles: 4, exemples: "grand, moyen, petit", volume_cumule: 1010 });
    expect(out[0].priority).toBe("medium"); // 4 mots-clés
    const none = serpFeatureGapIdeas([check("a", ["images"]), check("b", ["images"])], NOW);
    expect(none[0].rationale.volume_cumule).toBeNull();
    expectReadable(out[0]);
  });

  it("priorités : 10 mots-clés ou 2000 de volume = haute ; 4 = moyenne ; sinon basse", () => {
    const many = Array.from({ length: 10 }, (_, i) => check(`k${i}`, ["video"]));
    expect(serpFeatureGapIdeas(many, NOW)[0].priority).toBe("high");
    expect(serpFeatureGapIdeas(many.slice(0, 9), NOW)[0].priority).toBe("medium");
    expect(serpFeatureGapIdeas([check("a", ["images"], [], 1999), check("b", ["images"], [], 1)], NOW)[0].priority).toBe("high");
    expect(serpFeatureGapIdeas([check("a", ["images"], [], 1998), check("b", ["images"], [], 1)], NOW)[0].priority).toBe("low");
  });

  it("encart IA, panneau de connaissances et carte locale ne sont jamais proposés, même manquants sur 10 mots-clés", () => {
    expect([...SERP_GAP_EXCLUDED_FEATURES].sort()).toEqual(["ai_overview", "knowledge_graph", "local_pack"]);
    const checks = Array.from({ length: 10 }, (_, i) => check(`k${i}`, ["ai_overview", "knowledge_graph", "local_pack", "people_also_ask"]));
    const out = serpFeatureGapIdeas(checks, NOW);
    expect(out.map((c) => c.subject)).toEqual(["people_also_ask"]);
  });

  it("une candidate par élément, triées par nombre de mots-clés décroissant", () => {
    const out = serpFeatureGapIdeas(
      [check("a", ["video", "images"]), check("b", ["video", "images"]), check("c", ["video"])],
      NOW,
    );
    expect(out.map((c) => c.subject)).toEqual(["video", "images"]);
  });
});
