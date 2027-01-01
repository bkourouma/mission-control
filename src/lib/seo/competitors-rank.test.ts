import { describe, expect, it } from "vitest";
import { computeIndicators } from "./rank-metrics-core";
import {
  GENERIC_DOMAINS,
  addDays,
  aggregateWeek,
  bestEntryFor,
  buildDiscovery,
  computeDomainMetrics,
  computeVariations,
  computeWeights,
  dedupeByKeyword,
  discoveryHost,
  isGenericDomain,
  metricsForDomain,
  occupiedFeatureCount,
  pickReferenceWeek,
  positionOf,
  serpFeatureStats,
  variationDepth,
  visibilityOf,
} from "./competitors-rank";
import type { CheckInput } from "./competitors-rank";
import { ctrAt, ctrFromCurve, standardCurvePoints } from "./rank-ctr";
import { rankedAverage } from "./rank-metrics-average";
import { parseRankResults } from "./rank-types";
import type { RankResult } from "./rank-types";

const check = (id: string, over: Partial<CheckInput> = {}): CheckInput => ({
  keywordId: id,
  query: `mot ${id}`,
  volume: null,
  position: null,
  url: null,
  results: [],
  ...over,
});

describe("CTR par position (courbe unique de rank-ctr)", () => {
  it("la visibilité et le trafic utilisent la courbe de rank-ctr, y compris pour les positions 11 à 20", () => {
    for (const position of [1, 10, 11, 15, 20, 21, 50, 51, 100]) {
      expect(visibilityOf([{ weight: 1, position }])).toBeCloseTo(100 * ctrAt(position), 9);
      const m = computeDomainMetrics([check("a", { volume: 1000, position })], computeWeights([check("a", { volume: 1000 })]), (c) => c.position);
      expect(m.estimatedTraffic).toBe(Math.round(1000 * ctrAt(position)));
    }
    // 20e position : 0,5 % (courbe de rank-ctr), et non 0,6 % comme l'ancienne copie.
    expect(visibilityOf([{ weight: 1, position: 20 }])).toBeCloseTo(0.5, 6);
  });
  it("non classé ou hors top 100 : aucun clic", () => {
    expect(visibilityOf([{ weight: 1, position: null }])).toBe(0);
    expect(visibilityOf([{ weight: 1, position: 101 }])).toBe(0);
  });
});

describe("poids et indicateurs", () => {
  it("aucun volume : tous pèsent 1, non pondéré", () => {
    const w = computeWeights([check("a"), check("b", { volume: 0 })]);
    expect(w.volumeWeighted).toBe(false);
    expect(w.totalWeight).toBe(2);
    expect(w.keywordsWithVolume).toBe(0);
  });
  it("certains volumes : un mot-clé sans volume pèse 0", () => {
    const w = computeWeights([check("a", { volume: 100 }), check("b")]);
    expect(w.volumeWeighted).toBe(true);
    expect(w.weights.get("a")).toBe(100);
    expect(w.weights.get("b")).toBe(0);
    expect(w.keywordsWithVolume).toBe(1);
  });
  it("tout en position 1 = 30 % ; poids nul = 0 sans division par zéro", () => {
    expect(visibilityOf([{ weight: 5, position: 1 }, { weight: 1, position: 1 }])).toBeCloseTo(30, 6);
    expect(visibilityOf([{ weight: 0, position: 1 }])).toBe(0);
    expect(visibilityOf([])).toBe(0);
  });
  it("métriques du site : pondérées par le volume, position moyenne des seuls mots-clés classés", () => {
    const checks = [check("a", { volume: 1000, position: 1 }), check("b", { volume: 3000, position: 20 }), check("c", { volume: 500 })];
    const m = metricsForDomain(checks, computeWeights(checks), { domain: "site.com", isSite: true });
    // (1000×0,3 + 3000×0,005 + 500×0) ÷ 4500 × 100 (position 20 : 0,005 selon la courbe unique de rank-ctr)
    expect(m.visibilityPct).toBeCloseTo(((300 + 15) / 4500) * 100, 2);
    // Même définition que l'écran Positions (rankedAverage) : le non classé n'est PAS compté pour 100.
    expect(m.averagePosition).toBeCloseTo((1 + 20) / 2, 2);
    expect(m.averagePosition).toBe(rankedAverage([1, 20, null]).value);
    expect(m.estimatedTraffic).toBe(315);
    expect(m).toMatchObject({ top3: 1, top10: 1, ranked: 2, keywords: 3 });
  });
  it("visibilité : même calcul et même arrondi (1 décimale) que l'écran Positions, jamais 8,25 → 8,3 après un arrondi à 2 décimales", () => {
    // 8,2499… % : l'ancien arrondi à 2 décimales donnait 8,25, puis l'affichage à 1 décimale 8,3 (Positions affichait 8,2).
    const checks = [check("a", { volume: 10_000, position: 3 }), check("b", { volume: 5_000, position: null }), check("c", { volume: null, position: 40 })];
    for (const c of [checks, [check("a", { volume: 1000, position: 5 }), check("b", { volume: 3000 })]]) {
      const m = metricsForDomain(c, computeWeights(c), { domain: "site.com", isSite: true });
      const positions = computeIndicators(c.map((x) => ({ position: x.position, volume: x.volume })));
      expect(m.visibilityPct).toBe(positions.visibilityPct);
      expect(m.visibilityPct).toBe(Math.round((m.visibilityPct ?? 0) * 10) / 10);
    }
  });
  it("sans volume : indicateurs non pondérés et trafic inconnu", () => {
    const checks = [check("a", { position: 1 }), check("b", { position: 3 })];
    const m = metricsForDomain(checks, computeWeights(checks), { domain: "site.com", isSite: true });
    expect(m.visibilityPct).toBeCloseTo(20, 2);
    expect(m.estimatedTraffic).toBeNull();
  });
  it("aucun relevé : position moyenne null (l'écran affiche « — »), trafic inconnu, le reste à 0", () => {
    const m = computeDomainMetrics([], computeWeights([]), () => null);
    expect(m).toEqual({ visibilityPct: 0, averagePosition: null, estimatedTraffic: null, top3: 0, top10: 0, ranked: 0, keywords: 0 });
  });
});

describe("positions d'un domaine", () => {
  const results: RankResult[] = [
    [1, "autreconcurrent.com"],
    [3, "blog.concurrent.com", "https://blog.concurrent.com/a"],
    [5, "concurrent.com", "https://concurrent.com/b"],
  ];
  it("plus petit rang, sous-domaines compris, sans faux positif", () => {
    expect(bestEntryFor(results, "concurrent.com")).toEqual({ rank: 3, url: "https://blog.concurrent.com/a" });
    expect(bestEntryFor(results, "inconnu.com")).toBeNull();
    expect(bestEntryFor(results, "www.concurrent.com")?.rank).toBe(3);
  });
  it("le site utilise la colonne position, un concurrent sans apparition donne null", () => {
    const c = check("a", { position: 7, url: "https://site.com/x", results });
    expect(positionOf(c, { domain: "site.com", isSite: true })).toEqual({ position: 7, url: "https://site.com/x" });
    expect(positionOf(c, { domain: "rien.com", isSite: false })).toEqual({ position: null, url: null });
  });
  it("résultats JSON invalides : tableau vide, aucune apparition", () => {
    const results = parseRankResults("{pas du json");
    const c = check("a", { results });
    expect(positionOf(c, { domain: "concurrent.com", isSite: false }).position).toBeNull();
  });
  it("concurrent sans aucune apparition : valeurs à 0, position moyenne 100", () => {
    const checks = [check("a", { volume: 10, position: 1 })];
    const m = metricsForDomain(checks, computeWeights(checks), { domain: "absent.com", isSite: false });
    expect(m).toMatchObject({ visibilityPct: 0, averagePosition: null, estimatedTraffic: 0, ranked: 0, keywords: 1 });
  });
});

describe("semaines", () => {
  it("dédoublonne par mot-clé en gardant le plus récent", () => {
    const rows = [
      { keywordId: "a", checkedAt: new Date("2026-10-05"), n: 1 },
      { keywordId: "a", checkedAt: new Date("2026-10-07"), n: 2 },
      { keywordId: "b", checkedAt: new Date("2026-10-06"), n: 3 },
    ];
    expect(dedupeByKeyword(rows).map((r) => r.n).sort()).toEqual([2, 3]);
  });
  it("addDays traverse les mois", () => {
    expect(addDays("2026-10-26", 7)).toBe("2026-11-02");
    expect(addDays("2026-10-05", -7)).toBe("2026-09-28");
  });
  it("semaine de référence : la plus proche de dernière − fenêtre, antérieure à la dernière", () => {
    const weeks = ["2026-09-07", "2026-09-21", "2026-10-05", "2026-10-12", "2026-10-19"];
    expect(pickReferenceWeek(weeks, "2026-10-19", 7)).toBe("2026-10-12");
    expect(pickReferenceWeek(weeks, "2026-10-19", 30)).toBe("2026-09-21");
    expect(pickReferenceWeek(weeks, "2026-10-19", 90)).toBe("2026-09-07");
    expect(pickReferenceWeek(["2026-10-19"], "2026-10-19", 30)).toBeNull();
    expect(pickReferenceWeek([], "2026-10-19", 30)).toBeNull();
  });
});

describe("éléments de la page de résultats", () => {
  const rows = [
    { features: ["ai_overview", "local_pack"] as const, ownFeatures: ["local_pack"] as const },
    { features: ["local_pack"] as const, ownFeatures: [] },
  ];
  it("comptes par élément présent et couples occupés", () => {
    expect(serpFeatureStats(rows)).toEqual([
      { feature: "ai_overview", present: 1, owned: 0 },
      { feature: "local_pack", present: 2, owned: 1 },
    ]);
    expect(occupiedFeatureCount(rows)).toBe(1);
    expect(serpFeatureStats([])).toEqual([]);
  });
});

describe("domaines génériques", () => {
  it("rapprochement par domaine ou sous-domaine", () => {
    expect(GENERIC_DOMAINS).toContain("wikipedia.org");
    expect(isGenericDomain("fr.wikipedia.org")).toBe(true);
    expect(isGenericDomain("monwikipedia.org")).toBe(false);
  });
});

/** Relevés d'une semaine : `rows` = [mot-clé, volume, entrées]. */
function week(rows: [string, number | null, RankResult[]][]): CheckInput[] {
  return rows.map(([id, volume, results]) => check(id, { volume, results }));
}

describe("découverte", () => {
  const site = "site.com";
  // Rang 30 d'un domaine non suivi : la semaine est « complète » (profondeur 100).
  const fullLatest = week([
    ["k1", 1000, [[1, "rival.com"], [2, "site.com"], [3, "wikipedia.org"], [30, "lointain.com"]]],
    ["k2", 1000, [[2, "rival.com"], [15, "nouveau.com"], [4, "suivi.com"]]],
  ]);
  const reducedRef = week([
    ["k1", 1000, [[1, "rival.com"], [5, "suivi.com"]]],
    ["k2", 1000, [[3, "rival.com"], [4, "suivi.com"]]],
  ]);

  it("profondeur : 20 si aucune entrée > 20 d'un domaine non suivi, 100 sinon", () => {
    expect(aggregateWeek(fullLatest, site, ["suivi.com"]).depth).toBe(100);
    expect(aggregateWeek(reducedRef, site, ["suivi.com"]).depth).toBe(20);
    // Une entrée > 20 d'un domaine SUIVI ne rend pas la semaine complète.
    expect(aggregateWeek(week([["k", 1, [[40, "suivi.com"], [3, "x.com"]]]]), site, ["suivi.com"]).depth).toBe(20);
    expect(aggregateWeek([], site, []).depth).toBe(20);
  });

  it("exclut le site et replie les sous-domaines d'un concurrent suivi", () => {
    const agg = aggregateWeek(week([["k", 1, [[1, "blog.suivi.com"], [2, "site.com"], [3, "blog.site.com"], [4, "autresuivi.com"]]]]), site, ["suivi.com"]);
    expect([...agg.domains.keys()].sort()).toEqual(["autresuivi.com", "suivi.com"]);
  });

  it("profondeur commune 20 : les rangs > 20 sont ignorés aux deux semaines, top100 reste connu", () => {
    const latest = aggregateWeek(fullLatest, site, ["suivi.com"]);
    const reference = aggregateWeek(reducedRef, site, ["suivi.com"]);
    const out = buildDiscovery({ latest, reference, trackedDomains: ["suivi.com"], showGeneric: true });
    expect(out.depth).toBe(20);
    const domains = out.mostPresent.map((r) => r.domain);
    expect(domains).not.toContain("lointain.com"); // rang 30 hors profondeur
    expect(domains).not.toContain("site.com");
    const rival = out.mostPresent.find((r) => r.domain === "rival.com");
    expect(rival).toMatchObject({ top3: 2, top10: 2, top20: 2, top100: 2, tracked: false, generic: false });
    // 2 mots-clés pondérés 1000/1000 : (0,3 + 0,15) ÷ 2 × 100 = 22,5 ; précédent (0,3 + 0,10) ÷ 2 = 20
    expect(rival?.visibilityPct).toBeCloseTo(22.5, 2);
    expect(rival?.previousVisibilityPct).toBeCloseTo(20, 2);
    expect(rival?.deltaPct).toBeCloseTo(2.5, 2);
    expect(out.mostPresent[0].domain).toBe("rival.com");
    expect(out.mostPresent.find((r) => r.domain === "suivi.com")?.tracked).toBe(true);
  });

  it("nouveaux venus : seulement avec une référence, hors profondeur exclue ; les nouveaux ne sont pas des « risers »", () => {
    const latest = aggregateWeek(fullLatest, site, ["suivi.com"]);
    const reference = aggregateWeek(reducedRef, site, ["suivi.com"]);
    const out = buildDiscovery({ latest, reference, trackedDomains: ["suivi.com"], showGeneric: true });
    expect(out.newcomers.map((r) => r.domain)).toEqual(["wikipedia.org", "nouveau.com"]);
    expect(out.risers.map((r) => r.domain)).toEqual(["rival.com"]);
    expect(out.risers.some((r) => out.newcomers.some((n) => n.domain === r.domain))).toBe(false);

    const sans = buildDiscovery({ latest, reference: null, trackedDomains: ["suivi.com"], showGeneric: true });
    expect(sans.depth).toBe(100);
    expect(sans.newcomers).toEqual([]);
    expect(sans.risers).toEqual([]);
    expect(sans.mostPresent.find((r) => r.domain === "lointain.com")).toMatchObject({ top100: 1, top20: 0, previousVisibilityPct: null, deltaPct: null });
  });

  it("génériques retirés des trois listes et comptés ; showGeneric les garde", () => {
    const latest = aggregateWeek(fullLatest, site, ["suivi.com"]);
    const reference = aggregateWeek(reducedRef, site, ["suivi.com"]);
    const masque = buildDiscovery({ latest, reference, trackedDomains: ["suivi.com"], showGeneric: false });
    expect(masque.hiddenGeneric).toBe(1);
    expect([...masque.mostPresent, ...masque.newcomers, ...masque.risers].some((r) => r.generic)).toBe(false);
    const montre = buildDiscovery({ latest, reference, trackedDomains: ["suivi.com"], showGeneric: true });
    expect(montre.hiddenGeneric).toBe(0);
    expect(montre.mostPresent.some((r) => r.generic)).toBe(true);
  });

  it("tri : visibilité décroissante, puis top 10, puis domaine ; 50 au plus", () => {
    const many = week([["k", 100, Array.from({ length: 60 }, (_, i): RankResult => [i + 1, `d${String(i).padStart(2, "0")}.com`])]]);
    const out = buildDiscovery({ latest: aggregateWeek(many, site, []), reference: null, trackedDomains: [], showGeneric: true });
    expect(out.mostPresent).toHaveLength(50);
    expect(out.mostPresent[0].domain).toBe("d00.com");
    const egalite = week([["k", 100, [[50, "b.com"], [51, "a.com"], [52, "c.com"]]], ["z", 100, []]]);
    const e = buildDiscovery({ latest: aggregateWeek(egalite, site, []), reference: null, trackedDomains: [], showGeneric: true });
    expect(e.mostPresent.map((r) => r.domain)).toEqual(["b.com", "a.com", "c.com"]); // 0,003 puis 0,001 (c et a égaux : a avant c)
  });

  it("« google play » (nom de site, pas un hôte) : hôte réel lu dans l'URL relevée, sinon entrée écartée", () => {
    const agg = aggregateWeek(
      week([
        ["k1", 100, [[1, "google play", "https://play.google.com/store/apps/details?id=ci.ecole"], [2, "rival.com"]]],
        ["k2", 100, [[3, "google play"], [4, "ZenAPI"], [5, "Blocimo", "https://www.google.com/goto?url=CAES"]]],
      ]),
      site,
      [],
    );
    expect([...agg.domains.keys()].sort()).toEqual(["play.google.com", "rival.com"]);
    const out = buildDiscovery({ latest: agg, reference: null, trackedDomains: [], showGeneric: true });
    expect(out.mostPresent.map((r) => r.domain)).not.toContain("google play");
    // play.google.com est une plateforme (google.com) : masquée par défaut, comme les autres généralistes.
    expect(out.mostPresent.find((r) => r.domain === "play.google.com")?.generic).toBe(true);
  });

  it("discoveryHost : hôte valide gardé, nom de marque remplacé par l'hôte de l'URL ou écarté", () => {
    expect(discoveryHost("www.Rival.com")).toBe("rival.com");
    expect(discoveryHost("google play", "https://play.google.com/store/apps/details?id=x")).toBe("play.google.com");
    expect(discoveryHost("google play")).toBeNull();
    expect(discoveryHost("Blocimo", "https://www.google.com/url?q=x")).toBeNull();
    expect(discoveryHost("Marque", "pas une url")).toBeNull();
  });

  it("aucune donnée : listes vides sans erreur", () => {
    const out = buildDiscovery({ latest: aggregateWeek([], site, []), reference: null, trackedDomains: [], showGeneric: false });
    expect(out).toMatchObject({ depth: 20, mostPresent: [], newcomers: [], risers: [], hiddenGeneric: 0 });
  });
});

describe("variations", () => {
  const siteTarget = { domain: "site.com", isSite: true };
  const mk = (id: string, position: number | null, over: Partial<CheckInput> = {}) => check(id, { position, ...over });

  it("classe gagné, perdu, hausse, baisse, stable ; change = avant − après", () => {
    const reference = [mk("g", null), mk("l", 4), mk("u", 10), mk("d", 3), mk("s", 7), mk("n", null)];
    const latest = [mk("g", 8, { url: "https://site.com/g" }), mk("l", null), mk("u", 4), mk("d", 9), mk("s", 7), mk("n", null)];
    const out = computeVariations({ latest, reference, target: siteTarget, depth: 100 });
    expect(out.counts).toEqual({ gained: 1, lost: 1, up: 1, down: 1, same: 1 });
    expect(out.comparedKeywords).toBe(6);
    const by = Object.fromEntries(out.rows.map((r) => [r.kind, r]));
    expect(by.up).toMatchObject({ before: 10, after: 4, change: 6 });
    expect(by.down).toMatchObject({ before: 3, after: 9, change: -6 });
    expect(by.gained).toMatchObject({ before: null, after: 8, change: null, url: "https://site.com/g" });
    expect(by.lost).toMatchObject({ before: 4, after: null, change: null, url: null });
    expect(by.same).toMatchObject({ change: 0 });
    expect(out.rows.map((r) => r.kind)).toEqual(["gained", "up", "down", "lost", "same"]);
  });

  it("jamais « gagné » parce que le mot-clé est nouveau (absent de la référence)", () => {
    const out = computeVariations({ latest: [mk("nouveau", 2)], reference: [mk("autre", 5)], target: siteTarget, depth: 100 });
    expect(out.counts.gained).toBe(0);
    expect(out.comparedKeywords).toBe(0);
    expect(out.rows).toEqual([]);
  });

  it("tri : gagnés par volume décroissant, hausses par |change| décroissant", () => {
    const reference = [mk("a", null), mk("b", null), mk("c", 20), mk("d", 20)];
    const latest = [mk("a", 5, { volume: 10 }), mk("b", 5, { volume: 900 }), mk("c", 18), mk("d", 2)];
    const out = computeVariations({ latest, reference, target: siteTarget, depth: 100 });
    expect(out.rows.map((r) => r.keywordId)).toEqual(["b", "a", "d", "c"]);
  });

  it("concurrent : plus petit rang parmi les entrées, URL de l'entrée la mieux classée", () => {
    const reference = [check("k", { results: [[12, "blog.rival.com"]] })];
    const latest = [check("k", { results: [[9, "x.com"], [4, "rival.com", "https://rival.com/a"], [6, "blog.rival.com", "https://blog.rival.com/b"]] })];
    const out = computeVariations({ latest, reference, target: { domain: "rival.com", isSite: false }, depth: 100 });
    expect(out.rows[0]).toMatchObject({ kind: "up", before: 12, after: 4, change: 8, url: "https://rival.com/a" });
  });

  it("profondeur 20 : un rang 40 compte « non classé » aux deux semaines", () => {
    const reference = [check("k", { results: [[40, "rival.com"]] })];
    const latest = [check("k", { results: [[3, "rival.com"]] })];
    const out = computeVariations({ latest, reference, target: { domain: "rival.com", isSite: false }, depth: 20 });
    expect(out.rows[0]).toMatchObject({ kind: "gained", before: null, after: 3 });
    const large = computeVariations({ latest, reference, target: { domain: "rival.com", isSite: false }, depth: 100 });
    expect(large.rows[0]).toMatchObject({ kind: "up", before: 40, change: 37 });
  });

  it("profondeur selon le suivi du concurrent", () => {
    const ref = "2026-09-14"; // +14 jours = 2026-09-28
    expect(variationDepth({ referenceDepth: 100, isSite: false, trackedSince: null, referenceWeek: ref })).toBe(100);
    expect(variationDepth({ referenceDepth: 20, isSite: true, trackedSince: null, referenceWeek: ref })).toBe(100);
    expect(variationDepth({ referenceDepth: 20, isSite: false, trackedSince: new Date("2026-09-28T00:00:00Z"), referenceWeek: ref })).toBe(100);
    expect(variationDepth({ referenceDepth: 20, isSite: false, trackedSince: new Date("2026-09-28T00:00:01Z"), referenceWeek: ref })).toBe(20);
    expect(variationDepth({ referenceDepth: 20, isSite: false, trackedSince: null, referenceWeek: ref })).toBe(20);
  });
});

describe("computeDomainMetrics : courbe de taux de clic fournie", () => {
  const checks = [check("a", { volume: 1000 }), check("b", { volume: 500 })];
  const weights = computeWeights(checks);
  const positionFor = (c: CheckInput) => (c.keywordId === "a" ? 2 : 14);

  it("sans courbe : courbe standard (inchangé)", () => {
    const m = computeDomainMetrics(checks, weights, positionFor);
    expect(m.estimatedTraffic).toBe(Math.round(1000 * ctrAt(2) + 500 * ctrAt(14)));
  });

  it("avec une courbe calibrée : trafic et visibilité suivent cette courbe", () => {
    const ctr = ctrFromCurve(standardCurvePoints().map((p) => p / 2));
    const m = computeDomainMetrics(checks, weights, positionFor, ctr);
    expect(m.estimatedTraffic).toBe(Math.round(1000 * ctr(2) + 500 * ctr(14)));
    expect(m.visibilityPct).toBe(computeIndicators([{ position: 2, volume: 1000 }, { position: 14, volume: 500 }], ctr).visibilityPct);
    expect(m.estimatedTraffic).not.toBe(computeDomainMetrics(checks, weights, positionFor).estimatedTraffic);
  });
});
