import { describe, expect, it } from "vitest";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { computeIndicators, isRelativeTarget, keywordWeights, normalizeUrl, pathKey, referenceWeekFor, urlMatchesTarget } from "@/lib/seo/rank-metrics-core";
import {
  buildCannibalizationView,
  buildLandscapeSummary,
  buildLandscapeView,
  buildOverviewView,
  buildPagesView,
  buildSerpFeaturesView,
  shareOfVoiceWeeks,
  viewWeek,
  weeklyIndicators,
} from "@/lib/seo/rank-metrics";
import { makeDataset, type TestKeyword, type TestPoint } from "@/lib/seo/rank-test-helpers";

// Période par défaut des jeux de test : 28 j au 2026-10-21, soit les lundis 09-28, 10-05, 10-12, 10-19 (précédente : 08-31 à 09-21).
const A = "https://www.Exemple.com/tarifs/";
const KEYWORDS: TestKeyword[] = [
  { id: "a", volume: 1000, target: "/tarifs" },
  { id: "b", volume: 600, target: "https://exemple.com/blog" },
  { id: "c", volume: null },
  { id: "d", volume: 200 },
];
const POINTS: TestPoint[] = [
  ["a", "2026-09-21", 5, A],
  ["b", "2026-09-21", null],
  ["b", "2026-10-05", 15, "https://exemple.com/blog/x"],
  ["a", "2026-10-12", 3, A],
  ["d", "2026-10-12", 7, "https://exemple.com/d"],
  ["a", "2026-10-19", 2, A],
  ["b", "2026-10-19", 8, "https://exemple.com/blog/x"],
  ["c", "2026-10-19", 4, "https://exemple.com/c"],
  ["d", "2026-10-19", null],
];

describe("computeIndicators", () => {
  it("jeu vide : tout à null / 0", () => {
    expect(computeIndicators([])).toEqual({ checked: 0, visibilityPct: null, estimatedTraffic: null, averagePosition: null, observedAveragePosition: null, unrankedCount: 0, shareOfVoicePct: null, ranked: 0, top3: 0, top10: 0 });
  });

  it("sépare la moyenne observée (sur les classés) de la moyenne pénalisée (100)", () => {
    const r = computeIndicators([
      { position: 10, volume: 100 },
      { position: 20, volume: 100 },
      { position: null, volume: 100 },
    ]);
    expect(r.observedAveragePosition).toBe(15.0);
    expect(r.averagePosition).toBe(43.3); // (10 + 20 + 100) / 3
    expect(r.unrankedCount).toBe(1);
    expect(r.ranked).toBe(2);
  });

  it("non classé : CTR 0 et position 100 dans la moyenne", () => {
    const r = computeIndicators([
      { position: 1, volume: 1000 },
      { position: null, volume: 100 },
    ]);
    expect(r.checked).toBe(2);
    expect(r.visibilityPct).toBe(27.3); // 1000 x 0,30 / 1100
    expect(r.estimatedTraffic).toBe(300);
    expect(r.averagePosition).toBe(50.5);
    expect(r.shareOfVoicePct).toBeNull(); // dépend des concurrents : renseignée par les vues
    expect([r.ranked, r.top3, r.top10]).toEqual([1, 1, 1]);
  });

  it("volume inconnu : poids = médiane des volumes connus, trafic 0", () => {
    const rows = [
      { position: 1, volume: 100 },
      { position: 1, volume: 300 },
      { position: null, volume: null },
    ];
    expect(keywordWeights(rows)).toEqual([100, 300, 200]);
    const r = computeIndicators(rows);
    expect(r.estimatedTraffic).toBe(120); // seuls les volumes connus comptent : 100 x 0,3 + 300 x 0,3 = 120
    expect(r.visibilityPct).toBe(Math.round(((100 * 0.3 + 300 * 0.3) / 600) * 1000) / 10);
  });

  it("aucun volume connu : tous les poids valent 1, trafic inconnu", () => {
    const rows = [
      { position: 1, volume: null },
      { position: null, volume: null },
    ];
    expect(keywordWeights(rows)).toEqual([1, 1]);
    const r = computeIndicators(rows);
    expect(r.visibilityPct).toBe(15);
    expect(r.estimatedTraffic).toBeNull();
  });

  it("volume 0 = poids 0 ; si tous les poids sont 0, repli sur des poids de 1", () => {
    expect(keywordWeights([{ position: 1, volume: 0 }, { position: 1, volume: 50 }])).toEqual([0, 50]);
    expect(keywordWeights([{ position: 1, volume: 0 }, { position: null, volume: 0 }])).toEqual([1, 1]);
    expect(computeIndicators([{ position: 1, volume: 0 }, { position: null, volume: 0 }]).visibilityPct).toBe(15);
    // un volume 0 (poids 0) n'influence pas la visibilité
    expect(computeIndicators([{ position: 1, volume: 100 }, { position: null, volume: 0 }]).visibilityPct).toBe(30);
  });
});

describe("weeklyIndicators", () => {
  it("une entrée par semaine, croissante ; chaque semaine ne compte que les mots-clés relevés cette semaine-là", () => {
    const ds = makeDataset({ keywords: KEYWORDS, points: POINTS });
    const weekly = weeklyIndicators(ds);
    expect(weekly.map((w) => w.week)).toEqual(["2026-09-21", "2026-10-05", "2026-10-12", "2026-10-19"]); // semaines non consécutives
    expect(weekly.map((w) => w.checked)).toEqual([2, 1, 2, 4]);
    expect(weekly[3]).toMatchObject({ visibilityPct: 8.6, estimatedTraffic: 165, averagePosition: 28.5, ranked: 3, top3: 1, top10: 3 });
  });

  it("ignore les relevés d'un mot-clé inconnu du jeu ; aucun relevé = série vide", () => {
    const ds = makeDataset({ keywords: [{ id: "a", volume: 10 }], points: [["zzz", "2026-10-19", 1], ["a", "2026-10-19", 1]] });
    expect(weeklyIndicators(ds)[0].checked).toBe(1);
    expect(weeklyIndicators(makeDataset({ keywords: [{ id: "a" }], points: [] }))).toEqual([]);
  });

  it("exclut les relevés status = ERREUR des moyennes, visibilité, variations et séries, et expose status/confirmStatus sur OverviewRow", () => {
    const base = makeDataset({
      keywords: [{ id: "a", volume: 1000 }, { id: "b", volume: 1000 }],
      points: [
        ["a", "2026-10-12", 2],
        ["b", "2026-10-12", 4],
        ["a", "2026-10-19", 2],
        ["b", "2026-10-19", null],
      ],
    });
    const withError = {
      ...base,
      points: base.points.map((p) =>
        p.keywordId === "b" && p.weekStart === "2026-10-19"
          ? { ...p, status: "ERREUR" as const, confirmStatus: "PENDING" as const }
          : { ...p, status: "OK" as const, confirmStatus: "NONE" as const },
      ),
    };
    const weekly = weeklyIndicators(withError);
    // Semaine du 19 : seul « a » (pos 2) compte, le relevé ERREUR de « b » est exclu !
    expect(weekly[1]).toMatchObject({ week: "2026-10-19", checked: 1, ranked: 1, observedAveragePosition: 2 });

    const landscape = buildLandscapeView(withError);
    // « b » retombe sur son dernier relevé OK dans la période (10-12, pos 4) -> aucun faux unrankedCount dû à ERREUR !
    expect(landscape.unrankedCount).toBe(0);
    expect(landscape.observedAveragePosition).toBe(3);

    const withSuspect = {
      ...base,
      points: base.points.map((p) =>
        p.keywordId === "b" && p.weekStart === "2026-10-19"
          ? { ...p, status: "SUSPECT" as const, confirmStatus: "PENDING" as const }
          : { ...p, status: "OK" as const, confirmStatus: "NONE" as const },
      ),
    };
    const overview = buildOverviewView(withSuspect, new Map(), { proposals: [] });
    expect(overview.rows.find((r) => r.keywordId === "b")).toMatchObject({ status: "SUSPECT", confirmStatus: "PENDING" });
    expect(overview.rows.find((r) => r.keywordId === "a")).toMatchObject({ status: "OK", confirmStatus: "NONE" });
  });
});

describe("buildLandscapeView", () => {
  const view = buildLandscapeView(makeDataset({ keywords: KEYWORDS, points: POINTS }));

  it("semaine, comptes, KPI, valeur précédente et courbes", () => {
    expect(view.week).toBe("2026-10-19");
    expect(view.weeksInPeriod).toBe(3);
    expect([view.trackedKeywords, view.checkedKeywords]).toEqual([4, 4]);
    expect(view.visibility).toEqual({ value: 8.6, previous: 3.1, sparkline: [0.8, 8.8, 8.6], previousSparkline: [3.1] });
    expect(view.estimatedTraffic).toMatchObject({ value: 165, previous: 50 });
    expect(view.averagePosition).toMatchObject({ value: 4.7, previous: 5 }); // classés seulement : (2 + 8 + 4) / 3 ; avant : seul « a » est classé
    expect(view.shareOfVoice).toBeNull(); // aucun concurrent suivi : indicateur masqué
    expect(view.shareOfVoiceCompetitors).toBe(0);
  });

  it("répartition par tranche + non classés", () => {
    expect(view.distribution.checked).toBe(4);
    expect(view.distribution.unranked).toBe(1);
    expect(view.distribution.buckets.map((b) => [b.id, b.count])).toEqual([["top3", 1], ["4-10", 2], ["11-20", 0], ["21-50", 0], ["51-100", 0]]);
  });

  it("mouvements : new hors gains, left compté, impacts de trafic", () => {
    expect(view.moves).toEqual({ entered: 0, left: 1, up: 2, down: 0, same: 0, new: 1 });
    expect(view.topGains.map((m) => [m.keywordId, m.trafficImpact, m.places])).toEqual([["a", 50, 1], ["b", 10, 7]]);
    expect(view.topLosses.map((m) => [m.keywordId, m.kind, m.trafficImpact])).toEqual([["d", "left", -6]]);
    expect([...view.topGains, ...view.topLosses].some((m) => m.keywordId === "c")).toBe(false);
  });

  it("meilleurs mots-clés (classés, par trafic) et pages d'arrivée", () => {
    expect(view.bestKeywords.map((k) => k.keywordId)).toEqual(["a", "b", "c"]);
    expect(view.bestKeywords[2]).toMatchObject({ estimatedTraffic: null, volume: null });
    expect(view.landingPages.map((p) => [p.url, p.keywords, p.estimatedTraffic])).toEqual([
      [A, 1, 150],
      ["https://exemple.com/blog/x", 1, 15],
      ["https://exemple.com/c", 1, null],
    ]);
    expect(view.landingPages[0]).toMatchObject({ averagePosition: 2, top3: 1, bestKeyword: { query: "a", position: 2 } });
  });

  it("variations 7 / 30 / 90 jours à périmètre égal, tolérance de 3 jours", () => {
    const [v7, v30, v90] = view.variations;
    expect(v7).toMatchObject({ days: 7, referenceWeek: "2026-10-12", visibilityPoints: 3.7, trafficChange: 44, averagePositionPlaces: 3, up: 1, left: 1, down: 0, same: 0, entered: 0 });
    expect(v30).toMatchObject({ days: 30, referenceWeek: "2026-09-21", up: 1, entered: 1 });
    expect(v90).toEqual({ days: 90, referenceWeek: null, visibilityPoints: null, trafficChange: null, averagePositionPlaces: null, up: 0, down: 0, same: 0, entered: 0, left: 0 });
  });

  it("résumé : 2 à 5 phrases", () => {
    expect(view.summary.length).toBeGreaterThanOrEqual(2);
    expect(view.summary.length).toBeLessThanOrEqual(5);
    expect(view.summary[0]).toContain("Votre site est visible sur 8,6");
    expect(view.summary[0]).toContain("+5,5");
  });
});

describe("buildLandscapeView : cas limites", () => {
  it("aucun relevé : vue vide valide, résumé sans phrase absurde", () => {
    const v = buildLandscapeView(makeDataset({ keywords: [{ id: "a", volume: 10 }], points: [] }));
    expect(v.week).toBeNull();
    expect(v.checkedKeywords).toBe(0);
    expect(v.visibility).toEqual({ value: null, previous: null, sparkline: [], previousSparkline: [] });
    expect(v.distribution).toMatchObject({ checked: 0, unranked: 0 });
    expect(v.variations.every((x) => x.referenceWeek === null)).toBe(true);
    expect(v.summary.join(" ")).toContain("pas encore de relevé");
    expect(buildLandscapeView(makeDataset({ keywords: [], points: [] })).summary).toEqual([
      "Aucun mot-clé n'est suivi pour ces réglages.",
      "Ajoutez des mots-clés pour suivre la visibilité de votre site dans Google.",
    ]);
  });

  it("un seul relevé : pas de précédent, rien en gains / pertes", () => {
    const v = buildLandscapeView(makeDataset({ keywords: [{ id: "a", volume: 100 }], points: [["a", "2026-10-19", 3]] }));
    expect(v.moves).toMatchObject({ new: 1, up: 0, down: 0 });
    expect(v.topGains).toEqual([]);
    expect(v.topLosses).toEqual([]);
    expect(v.visibility.previous).toBeNull();
    expect(v.summary.join(" ")).not.toContain("Depuis le relevé précédent");
  });

  it("période précédente absente (comparaison désactivée) : previous null", () => {
    const v = buildLandscapeView(makeDataset({ keywords: KEYWORDS, points: POINTS, compare: false }));
    expect(v.visibility.value).toBe(8.6);
    expect(v.visibility.previous).toBeNull();
    expect(v.visibility.previousSparkline).toEqual([]);
    expect(v.summary[0]).not.toContain("période précédente");
  });

  it("période courte sans semaine : repli sur la dernière semaine disponible avant la fin", () => {
    // 7 j au 2026-10-21 = 10-15 à 10-21 (lundi 10-19) ; les relevés s'arrêtent au 10-05.
    const ds = makeDataset({ keywords: [{ id: "a", volume: 100 }], points: [["a", "2026-10-05", 1]], period: "7d", compare: false });
    expect(viewWeek(ds)).toBe("2026-10-05");
    const v = buildLandscapeView(ds);
    expect(v.week).toBe("2026-10-05");
    expect(v.visibility.value).toBe(30);
    expect(v.visibility.sparkline).toEqual([30]);
  });

  it("aucune semaine avant la fin de période : vue vide", () => {
    const ds = makeDataset({ keywords: [{ id: "a", volume: 100 }], points: [["a", "2026-11-02", 1]], period: "7d" });
    expect(viewWeek(ds)).toBeNull();
    expect(buildLandscapeView(ds).checkedKeywords).toBe(0);
  });

  it("un mot-clé relevé plus tôt dans la période garde son dernier relevé ; sans relevé dans la période = pas relevé", () => {
    const ds = makeDataset({
      keywords: [{ id: "a", volume: 100 }, { id: "b", volume: 100 }, { id: "c", volume: 100 }],
      points: [["a", "2026-10-05", 3], ["a", "2026-10-19", 2], ["b", "2026-10-05", 6], ["c", "2026-09-07", 1]],
    });
    const v = buildLandscapeView(ds);
    expect(v.week).toBe("2026-10-19");
    expect(v.checkedKeywords).toBe(2); // a et b ; c est hors période courante
    expect(v.distribution.buckets.find((b) => b.id === "4-10")?.count).toBe(1);
  });
});

describe("buildLandscapeSummary", () => {
  const base = buildLandscapeView(makeDataset({ keywords: KEYWORDS, points: POINTS }));

  it("phrases au vouvoiement : visibilité, top 3 / première page, mouvements, plus fort gain", () => {
    const s = base.summary;
    expect(s[1]).toBe("1 mot-clé est en top 3 et 3 en première page.");
    expect(s[2]).toBe("Depuis le relevé précédent : 2 gagnés, 0 perdu, 0 entré et 1 sorti.");
    expect(s[3]).toContain("Le plus fort gain : « a », passé de la position 3 à la position 2");
    expect(s[4]).toContain("La plus forte perte : « d », sorti du top 100");
  });

  it("visibilité stable ou en baisse, sans comparaison", () => {
    const stable = { ...base, visibility: { ...base.visibility, previous: base.visibility.value } };
    expect(buildLandscapeSummary(stable)[0]).toContain("stable par rapport à la période précédente");
    const down = { ...base, visibility: { ...base.visibility, previous: 20 } };
    expect(buildLandscapeSummary(down)[0]).toContain("−11,4");
    const none = { ...base, visibility: { ...base.visibility, previous: null } };
    expect(buildLandscapeSummary(none)[0]).not.toContain("(");
  });

  it("aucun mot-clé en première page, aucun mouvement, aucun gain", () => {
    const v = buildLandscapeView(makeDataset({ keywords: [{ id: "a", volume: 100 }], points: [["a", "2026-10-12", 30], ["a", "2026-10-19", 30]] }));
    expect(v.summary).toContain("Aucun de vos mots-clés n'est encore en première page.");
    expect(v.summary).toContain("Depuis le relevé précédent : aucun mouvement de position.");
    expect(v.summary.some((p) => p.includes("plus fort gain"))).toBe(false);
  });
});

describe("buildPagesView", () => {
  it("une ligne par URL classée (par trafic) et une ligne par mot-clé relevé avec l'état de la cible", () => {
    const v = buildPagesView(makeDataset({ keywords: KEYWORDS, points: POINTS }));
    expect(v.week).toBe("2026-10-19");
    expect(v.pages.map((p) => [p.url, p.estimatedTraffic])).toEqual([
      [A, 150],
      ["https://exemple.com/blog/x", 15],
      ["https://exemple.com/c", null],
    ]);
    expect(v.pages[0].keywords[0]).toMatchObject({ keywordId: "a", position: 2, places: 1, isTarget: true });
    expect(Object.fromEntries(v.targets.map((t) => [t.keywordId, t.state]))).toEqual({ a: "match", b: "mismatch", c: "no-target", d: "unranked" });
    expect(v.states).toEqual({ match: 1, mismatch: 1, "no-target": 1, unranked: 1 });
  });

  it("page cible relative contre page classée absolue, www / casse / barre finale ignorés ; mal ciblés comptés sur la page visée", () => {
    const v = buildPagesView(
      makeDataset({
        keywords: [
          { id: "k1", volume: 100, target: "/tarifs" },
          { id: "k2", volume: 100, target: "/tarifs" },
          { id: "k3", volume: 100, target: "WWW.exemple.com/Blog/" },
          { id: "k4", volume: 100, target: "   " },
        ],
        points: [
          ["k1", "2026-10-19", 1, "https://exemple.com/tarifs?x=1#top"], // la requête est gardée : /tarifs?x=1 n'est PAS /tarifs
          ["k2", "2026-10-19", 2, "https://exemple.com/tarifs/"],
          ["k3", "2026-10-19", 3, "https://exemple.com/Blog"],
          ["k4", "2026-10-19", 4, "https://exemple.com/"],
        ],
      }),
    );
    expect(Object.fromEntries(v.targets.map((t) => [t.keywordId, t.state]))).toEqual({ k1: "mismatch", k2: "match", k3: "match", k4: "no-target" });
    expect(v.targets.find((t) => t.keywordId === "k4")?.targetPage).toBeNull();

    const landing = buildLandscapeView(
      makeDataset({
        keywords: [{ id: "a", volume: 100, target: "/tarifs" }, { id: "e", volume: 50, target: "/tarifs" }],
        points: [["a", "2026-10-19", 2, "https://exemple.com/tarifs"], ["e", "2026-10-19", 20, "https://exemple.com/blog/x"]],
      }),
    ).landingPages;
    expect(landing.find((p) => p.url.endsWith("/tarifs"))?.mismatched).toBe(1);
    expect(landing.find((p) => p.url.endsWith("/blog/x"))?.mismatched).toBe(0);
  });

  it("classé sans adresse connue : rien à comparer ; vue vide sans relevé", () => {
    const v = buildPagesView(makeDataset({ keywords: [{ id: "a", target: "/x" }], points: [["a", "2026-10-19", 3, null]] }));
    expect(v.states.unranked).toBe(1);
    expect(v.pages).toEqual([]);
    expect(buildPagesView(makeDataset({ keywords: [{ id: "a" }], points: [] }))).toMatchObject({ week: null, pages: [], targets: [], states: { match: 0, mismatch: 0, "no-target": 0, unranked: 0 } });
  });
});

describe("buildCannibalizationView", () => {
  it("URL qui change : urls de la plus récente à la plus ancienne, santé en %", () => {
    const v = buildCannibalizationView(
      makeDataset({
        keywords: [{ id: "x", volume: 1000, target: "/p1" }, { id: "y" }, { id: "z" }],
        points: [
          ["x", "2026-10-05", 6, "https://exemple.com/p1"],
          ["x", "2026-10-12", 5, "https://exemple.com/p2"],
          ["x", "2026-10-19", 4, "https://www.exemple.com/p2/"], // même page que la semaine d'avant
          ["y", "2026-10-12", 1, "https://www.exemple.com/y"],
          ["y", "2026-10-19", 1, "https://exemple.com/y/"],
          ["z", "2026-10-19", null],
        ],
      }),
    );
    expect(v.rankedKeywords).toBe(2);
    expect(v.cannibalized).toHaveLength(1);
    const x = v.cannibalized[0];
    expect(x).toMatchObject({ keywordId: "x", position: 4, estimatedTraffic: 70, targetPage: "/p1" });
    expect(x.urls.map((u) => [u.url, u.lastWeek, u.weeks, u.bestPosition, u.current])).toEqual([
      ["https://www.exemple.com/p2/", "2026-10-19", 2, 4, true],
      ["https://exemple.com/p1", "2026-10-05", 1, 6, false],
    ]);
    expect(v.healthPct).toBe(50);
  });

  it("aucun mot-clé classé : santé null ; un mot-clé non classé à la dernière semaine n'a pas de page courante", () => {
    expect(buildCannibalizationView(makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-10-19", null]] }))).toEqual({ rankedKeywords: 0, cannibalized: [], healthPct: null });
    const v = buildCannibalizationView(
      makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-10-05", 3, "https://exemple.com/a"], ["a", "2026-10-12", 4, "https://exemple.com/b"], ["a", "2026-10-19", null]] }),
    );
    expect(v.cannibalized[0].position).toBeNull();
    expect(v.cannibalized[0].urls.some((u) => u.current)).toBe(false);
    expect(v.healthPct).toBe(0);
  });

  it("ne regarde que la période courante", () => {
    const v = buildCannibalizationView(
      makeDataset({ keywords: [{ id: "a" }], points: [["a", "2026-09-07", 3, "https://exemple.com/a"], ["a", "2026-10-19", 4, "https://exemple.com/b"]] }),
    );
    expect(v.cannibalized).toEqual([]);
    expect(v.healthPct).toBe(100);
  });

  it("détecte le double classement intra-SERP via ownUrls (même sur une seule semaine, sans alternance temporelle)", () => {
    const base = makeDataset({
      keywords: [
        { id: "co", volume: 500, target: "/cible" },
        { id: "ok", volume: 300, target: "/seule" },
      ],
      points: [
        ["co", "2026-10-19", 3, "https://exemple.com/generique"],
        ["ok", "2026-10-19", 2, "https://exemple.com/seule"],
      ],
    });
    base.points[0] = {
      ...base.points[0],
      ownUrls: [
        [3, "/generique"],
        [12, "/cible"],
      ],
    };
    base.points[1] = {
      ...base.points[1],
      ownUrls: [
        [2, "https://www.exemple.com/seule/"], // même URL normalisée que p.url -> pas de fausse cannibalisation
      ],
    };
    const v = buildCannibalizationView(base);
    expect(v.rankedKeywords).toBe(2);
    expect(v.healthPct).toBe(50);
    expect(v.cannibalized).toHaveLength(1);
    const co = v.cannibalized[0];
    expect(co).toMatchObject({ keywordId: "co", position: 3, targetPage: "/cible" });
    expect(co.urls.map((u) => [u.url, u.bestPosition, u.weeks, u.current])).toEqual([
      ["https://exemple.com/generique", 3, 1, true],
      ["/cible", 12, 1, false],
    ]);
  });
});

describe("buildSerpFeaturesView", () => {
  it("présent, occupé, opportunités, pourcentage et matrice", () => {
    const v = buildSerpFeaturesView(
      makeDataset({
        keywords: [{ id: "k1", volume: 100 }, { id: "k2", volume: 50 }, { id: "k3" }],
        points: [
          ["k1", "2026-10-19", 3, undefined, ["ai_overview", "images"], ["images"]],
          ["k2", "2026-10-19", null, null, ["images"], []],
          ["k3", "2026-10-19", 8, undefined, [], []],
        ],
      }),
    );
    expect(v.checkedKeywords).toBe(3);
    expect(v.features.map((f) => f.feature)).toEqual(["ai_overview", "featured_snippet", "local_pack", "people_also_ask", "knowledge_graph", "images", "video"]);
    const images = v.features.find((f) => f.feature === "images");
    expect(images).toMatchObject({ present: 2, owned: 1, opportunities: 1, presentPct: 66.7 });
    expect(images?.keywords.map((k) => [k.keywordId, k.owned])).toEqual([["k1", true], ["k2", false]]);
    expect(v.features.find((f) => f.feature === "ai_overview")).toMatchObject({ present: 1, owned: 0, opportunities: 1 });
    expect(v.features.find((f) => f.feature === "video")).toMatchObject({ present: 0, presentPct: 0 });
    expect(v.matrix.map((m) => m.keywordId)).toEqual(["k1", "k2", "k3"]);
  });

  it("sans relevé : pourcentage null, aucune ligne", () => {
    const v = buildSerpFeaturesView(makeDataset({ keywords: [{ id: "a" }], points: [] }));
    expect(v.checkedKeywords).toBe(0);
    expect(v.matrix).toEqual([]);
    expect(v.features.every((f) => f.presentPct === null && f.present === 0)).toBe(true);
  });
});

describe("buildSerpFeaturesView : occupants", () => {
  const W = "2026-10-19";
  it("occupants connus : top 5 hors site, concurrents suivis marqués, tri par mots-clés puis domaine", () => {
    const v = buildSerpFeaturesView(
      makeDataset({
        keywords: [{ id: "k1" }, { id: "k2" }, { id: "k3" }],
        competitors: [{ domain: "rival.com", name: null }],
        points: [
          ["k1", W, 3, undefined, ["images"], ["images"], { images: ["exemple.com", "zeta.com", "blog.rival.com", "alpha.com"] }],
          ["k2", W, 5, undefined, ["images"], [], { images: ["zeta.com", "rival.com", "sous.exemple.com"] }],
          ["k3", W, 8, undefined, ["images"], [], { images: ["zeta.com"] }],
        ],
      }),
    );
    const images = v.features.find((f) => f.feature === "images")!;
    // zeta : 3 mots-clés ; blog.rival.com et rival.com : 1 chacun ; alpha : 1 ; le site et son sous-domaine sont exclus.
    expect(images.topHolders).toEqual([
      { domain: "zeta.com", keywords: 3, isCompetitor: false },
      { domain: "alpha.com", keywords: 1, isCompetitor: false },
      { domain: "blog.rival.com", keywords: 1, isCompetitor: true },
      { domain: "rival.com", keywords: 1, isCompetitor: true },
    ]);
    expect(v.competitorDomains).toEqual(["rival.com"]);
    expect(v.holdersMissing).toBe(false);
    const k2 = images.keywords.find((k) => k.keywordId === "k2")!;
    expect(k2).toMatchObject({ holdersKnown: true, holders: ["zeta.com", "rival.com"] });
    expect(images.keywords.find((k) => k.keywordId === "k1")).toMatchObject({ owned: true, holders: ["zeta.com", "blog.rival.com", "alpha.com"] });
    const row = v.matrix.find((m) => m.keywordId === "k2")!;
    expect(row).toMatchObject({ holdersKnown: true, holders: { images: ["zeta.com", "rival.com"] }, unidentified: [] });
  });

  it("limite de 5 occupants par élément", () => {
    const holders = ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com", "g.com"];
    const v = buildSerpFeaturesView(makeDataset({ keywords: [{ id: "k1" }], points: [["k1", W, 2, undefined, ["video"], [], { video: holders }]] }));
    expect(v.features.find((f) => f.feature === "video")!.topHolders.map((h) => h.domain)).toEqual(["a.com", "b.com", "c.com", "d.com", "e.com"]);
  });

  it("relevé ancien : occupants inconnus (jamais « non identifié »), avertissement demandé", () => {
    const v = buildSerpFeaturesView(makeDataset({ keywords: [{ id: "k1" }], points: [["k1", W, 2, undefined, ["images", "video"], ["video"]]] }));
    expect(v.holdersMissing).toBe(true);
    expect(v.matrix[0]).toMatchObject({ holdersKnown: false, holders: {}, unidentified: [] });
    const images = v.features.find((f) => f.feature === "images")!;
    expect(images.topHolders).toEqual([]);
    expect(images.keywords[0]).toMatchObject({ holdersKnown: false, holders: [] });
  });

  it("relevé récent sans occupant pour un élément : « non identifié » ; relevé sans élément : pas d'avertissement", () => {
    const v = buildSerpFeaturesView(
      makeDataset({
        keywords: [{ id: "k1" }, { id: "k2" }],
        points: [
          ["k1", W, 2, undefined, ["images", "video"], [], { images: ["a.com"] }],
          ["k2", W, 4, undefined, [], []],
        ],
      }),
    );
    expect(v.holdersMissing).toBe(false);
    const k1 = v.matrix.find((m) => m.keywordId === "k1")!;
    expect(k1).toMatchObject({ holdersKnown: true, holders: { images: ["a.com"] }, unidentified: ["video"] });
    expect(v.matrix.find((m) => m.keywordId === "k2")).toMatchObject({ holdersKnown: true, unidentified: [] });
  });

  it("mélange ancien et récent : avertissement, et seuls les relevés connus comptent dans le top", () => {
    const v = buildSerpFeaturesView(
      makeDataset({
        keywords: [{ id: "k1" }, { id: "k2" }],
        points: [
          ["k1", W, 2, undefined, ["images"], [], { images: ["a.com"] }],
          ["k2", W, 3, undefined, ["images"], []],
        ],
      }),
    );
    expect(v.holdersMissing).toBe(true);
    expect(v.features.find((f) => f.feature === "images")!.topHolders).toEqual([{ domain: "a.com", keywords: 1, isCompetitor: false }]);
  });

  it("seul le domaine du site occupe : aucun autre occupant, ni concurrent", () => {
    const v = buildSerpFeaturesView(makeDataset({ keywords: [{ id: "k1" }], points: [["k1", W, 1, undefined, ["images"], ["images"], { images: ["exemple.com"] }]] }));
    expect(v.features.find((f) => f.feature === "images")!.topHolders).toEqual([]);
    expect(v.matrix[0].holders).toEqual({});
    expect(v.matrix[0].unidentified).toEqual([]);
  });
});

describe("buildOverviewView", () => {
  it("une ligne par mot-clé suivi, concurrents et extras", () => {
    const ds = makeDataset({
      keywords: [...KEYWORDS, { id: "e", volume: 10 }],
      points: POINTS,
      competitors: [{ domain: "concurrent-a.com", name: "A" }, { domain: "concurrent-b.com", name: null }],
    });
    const v = buildOverviewView(ds, new Map([["a", { "concurrent-a.com": 1 }]]), { proposals: [{ id: "p", query: "q", reason: null, page: null }] });
    expect(v.week).toBe("2026-10-19");
    expect(v.series.map((w) => w.week)).toEqual(["2026-10-05", "2026-10-12", "2026-10-19"]);
    expect(v.previousSeries.map((w) => w.week)).toEqual(["2026-09-21"]);
    expect(v.rows).toHaveLength(5);
    const a = v.rows.find((r) => r.keywordId === "a");
    expect(a).toMatchObject({ checked: true, position: 2, previousPosition: 3, places: 1, kind: "up", estimatedTraffic: 150, week: "2026-10-19" });
    expect(a?.competitorPositions).toEqual({ "concurrent-a.com": 1, "concurrent-b.com": null });
    const c = v.rows.find((r) => r.keywordId === "c");
    expect(c).toMatchObject({ kind: "new", previousPosition: null, volume: null, estimatedTraffic: null });
    expect(v.rows.find((r) => r.keywordId === "d")).toMatchObject({ checked: true, position: null, kind: "left", estimatedTraffic: 0 });
    expect(v.rows.find((r) => r.keywordId === "e")).toMatchObject({ checked: false, position: null, kind: null, week: null, competitorPositions: { "concurrent-a.com": null, "concurrent-b.com": null } });
    expect(v.competitors).toHaveLength(2);
    expect(v.proposals).toHaveLength(1);
  });
});

describe("briques : adresses et semaines de référence", () => {
  it("normalizeUrl", () => {
    expect(normalizeUrl("https://WWW.Exemple.com/Tarifs/?a=1#x")).toBe("exemple.com/Tarifs?a=1");
    expect(normalizeUrl("http://exemple.com/")).toBe("exemple.com");
    expect(normalizeUrl("exemple.com/a")).toBe("exemple.com/a");
    expect(normalizeUrl("   ")).toBeNull();
    expect(normalizeUrl(null)).toBeNull();
  });

  it("cible relative ou absolue", () => {
    expect(isRelativeTarget("/tarifs")).toBe(true);
    expect(isRelativeTarget("tarifs")).toBe(true);
    expect(isRelativeTarget("exemple.com/tarifs")).toBe(false);
    expect(isRelativeTarget("https://exemple.com")).toBe(false);
    expect(pathKey("https://exemple.com/tarifs/")).toBe("/tarifs");
    expect(pathKey("/")).toBe("/");
    expect(urlMatchesTarget("https://exemple.com/", "/")).toBe(true);
    expect(urlMatchesTarget(null, "/x")).toBe(false);
    expect(urlMatchesTarget("https://exemple.com/x", null)).toBe(false);
  });

  it("semaine de référence : la plus proche, tolérance de 3 jours, jamais la semaine de fin", () => {
    const weeks = ["2026-08-17", "2026-09-14", "2026-10-12", "2026-10-19"];
    expect(referenceWeekFor(weeks, "2026-10-19", 7)).toBe("2026-10-12");
    expect(referenceWeekFor(weeks, "2026-10-19", 30)).toBeNull(); // cible 09-19, écart de 5 j > 3 : aucune
    expect(referenceWeekFor(weeks, "2026-10-19", 90)).toBeNull();
    expect(referenceWeekFor(["2026-09-21", "2026-10-19"], "2026-10-19", 30)).toBe("2026-09-21");
    expect(referenceWeekFor(["2026-10-19"], "2026-10-19", 7)).toBeNull();
  });

  it("ctrAt reste cohérent avec les poids : volume 0 sans effet", () => {
    expect(ctrAt(3)).toBe(0.1);
  });
});

// ─────────────────────────────────────────────────────────────
// Part de voix (site + concurrents suivis)
// ─────────────────────────────────────────────────────────────

describe("part de voix : vues Paysage et Vue d'ensemble", () => {
  const COMPETITORS = [{ domain: "concurrent-a.com", name: "A" }, { domain: "concurrent-b.com", name: null }];
  const KW: TestKeyword[] = [{ id: "a", volume: 1000 }, { id: "b", volume: 1000 }];
  // Période courante : lundis 10-05, 10-12, 10-19 ; précédente : 09-21 (période 28 j au 2026-10-21 avec comparaison).
  const PTS: TestPoint[] = [
    ["a", "2026-09-21", 1],
    ["a", "2026-10-12", 1],
    ["b", "2026-10-12", null],
    ["a", "2026-10-19", 1],
    ["b", "2026-10-19", 2],
  ];
  const ranks = (keywordId: string, weekStart: string, a: number | null, b: number | null, hasResults = true) => ({
    keywordId,
    weekStart,
    ranks: { "concurrent-a.com": a, "concurrent-b.com": b },
    hasResults,
  });
  const RANKS = [
    ranks("a", "2026-09-21", 2, null), // site 0,30 ÷ (0,30 + 0,15) = 66,7
    ranks("a", "2026-10-12", 1, null), // 0,30 ÷ 0,60 ; b non classé du site, concurrent absent : 0 clic → 50
    ranks("b", "2026-10-12", null, null),
    ranks("a", "2026-10-19", 3, 2), // 0,30 ÷ (0,30 + 0,10 + 0,15) ; b : 0,15 ÷ (0,15 + 0,30) → total 0,45 ÷ 1,0
    ranks("b", "2026-10-19", 1, null),
  ];

  it("Paysage : valeur, valeur précédente et courbe issues de la même formule semaine par semaine", () => {
    const v = buildLandscapeView(makeDataset({ keywords: KW, points: PTS, competitors: COMPETITORS }), RANKS);
    expect(v.shareOfVoiceCompetitors).toBe(2);
    // 10-19 : site 1000×0,30 + 1000×0,15 = 450 ; concurrents 1000×(0,10+0,15) + 1000×0,30 = 550 → 45,0
    expect(v.shareOfVoice?.value).toBe(45);
    expect(v.shareOfVoice?.previous).toBe(66.7);
    // 10-12 : site 300 ; concurrent a (1er) 300 → 50,0
    expect(v.shareOfVoice?.sparkline).toEqual([50, 45]);
    expect(v.shareOfVoice?.previousSparkline).toEqual([66.7]);
  });

  it("Paysage : aucune donnée de concurrents (aucun résultat) : part de voix inconnue, jamais 100 %", () => {
    const v = buildLandscapeView(makeDataset({ keywords: KW, points: PTS, competitors: COMPETITORS }), []);
    expect(v.shareOfVoice).not.toBeNull();
    expect(v.shareOfVoice?.value).toBeNull();
    expect(v.shareOfVoice?.previous).toBeNull();
    expect(v.shareOfVoice?.sparkline).toEqual([]);
  });

  it("Paysage : semaines sans résultats = trou dans la courbe ; valeur précédente inconnue, pas de variation fictive", () => {
    const sparse = [
      ranks("a", "2026-09-21", null, null, false),
      ranks("a", "2026-10-12", null, null, false),
      ranks("b", "2026-10-12", null, null, false),
      ranks("a", "2026-10-19", 3, 2),
      ranks("b", "2026-10-19", 1, null),
    ];
    const v = buildLandscapeView(makeDataset({ keywords: KW, points: PTS, competitors: COMPETITORS }), sparse);
    expect(v.shareOfVoice?.value).toBe(45);
    expect(v.shareOfVoice?.previous).toBeNull();
    expect(v.shareOfVoice?.sparkline).toEqual([45]);
    expect(v.shareOfVoice?.previousSparkline).toEqual([]);
  });

  it("une semaine où au moins un relevé a des résultats garde la formule (les autres mots-clés comptent 0 clic)", () => {
    const partial = [ranks("a", "2026-10-19", 1, null), ranks("b", "2026-10-19", null, null, false)];
    const v = buildLandscapeView(makeDataset({ keywords: KW, points: PTS, competitors: COMPETITORS }), partial);
    // site 450 (1er et 2e) ; concurrent A 1er sur k1 : 300 → 450 ÷ 750 = 60
    expect(v.shareOfVoice?.value).toBe(60);
  });

  it("Paysage : personne n'est classé la semaine affichée : valeur null (affichée « — »), pas de point dans la courbe", () => {
    const v = buildLandscapeView(makeDataset({ keywords: [{ id: "a", volume: 10 }], points: [["a", "2026-10-19", null]], competitors: COMPETITORS }), []);
    expect(v.shareOfVoice).not.toBeNull();
    expect(v.shareOfVoice?.value).toBeNull();
    expect(v.shareOfVoice?.sparkline).toEqual([]);
  });

  it("Paysage : aucun concurrent suivi, l'indicateur est masqué même si des positions de concurrents sont fournies", () => {
    const v = buildLandscapeView(makeDataset({ keywords: KW, points: PTS }), RANKS);
    expect(v.shareOfVoice).toBeNull();
    expect(v.shareOfVoiceCompetitors).toBe(0);
  });

  it("Paysage : sans comparaison, pas de valeur précédente", () => {
    const v = buildLandscapeView(makeDataset({ keywords: KW, points: PTS, competitors: COMPETITORS, compare: false }), RANKS);
    expect(v.shareOfVoice?.previous).toBeNull();
    expect(v.shareOfVoice?.previousSparkline).toEqual([]);
  });

  it("Vue d'ensemble : séries avec la part de voix et indicateur disponible", () => {
    const extras = { proposals: [] };
    const v = buildOverviewView(makeDataset({ keywords: KW, points: PTS, competitors: COMPETITORS }), new Map(), extras, RANKS);
    expect(v.shareOfVoice).toEqual({ available: true, competitors: 2 });
    expect(v.series.map((w) => w.shareOfVoicePct)).toEqual([50, 45]); // une valeur par semaine relevée
    expect(v.previousSeries.map((w) => w.shareOfVoicePct)).toEqual([66.7]);
  });

  it("Vue d'ensemble : sans concurrent suivi, indicateur indisponible et courbe vide", () => {
    const v = buildOverviewView(makeDataset({ keywords: KW, points: PTS }), new Map(), { proposals: [] }, RANKS);
    expect(v.shareOfVoice).toEqual({ available: false, competitors: 0 });
    expect(v.series.every((w) => w.shareOfVoicePct === null)).toBe(true);
  });

  it("shareOfVoiceWeeks : semaines des périodes courante et précédente seulement", () => {
    const ds = makeDataset({ keywords: KW, points: [...PTS, ["a", "2026-08-03", 4]] });
    expect(shareOfVoiceWeeks(ds)).toEqual(["2026-09-21", "2026-10-12", "2026-10-19"]);
    expect(shareOfVoiceWeeks(makeDataset({ keywords: KW, points: [] }))).toEqual([]);
  });

  it("weeklyIndicators : part de voix renseignée avec les positions des concurrents", () => {
    const ds = makeDataset({ keywords: KW, points: PTS, competitors: COMPETITORS });
    expect(weeklyIndicators(ds, RANKS).map((w) => [w.week, w.shareOfVoicePct])).toEqual([["2026-09-21", 66.7], ["2026-10-12", 50], ["2026-10-19", 45]]);
    expect(weeklyIndicators(ds).every((w) => w.shareOfVoicePct === null)).toBe(true); // aucune donnée de concurrents
  });
});
