import { describe, expect, it } from "vitest";
import {
  CANNIBALIZATION_POSITIONS_GAINED,
  DEFAULT_CTR_CURVE,
  DEFAULT_EFFORT,
  DEFAULT_VALUE_PER_RESULT,
  EFFORT_BY_RULE,
  EFFORT_DIVISORS,
  NO_TRAFFIC_RULES,
  computeOpportunity,
  ctrAtPosition,
  effortOf,
  estimateGainClicks,
  normalizePagePath,
  parseCtrCurve,
  resolveValuePerResult,
  ruleOfDedupKey,
  trackedKeywordTargetPosition,
  type OpportunityGoal,
} from "./opportunity";

const goal = (over: Partial<OpportunityGoal> = {}): OpportunityGoal => ({ enabled: true, valuePerResult: 10, currency: "XOF", pagePath: null, ...over });
const CURVE = Array.from({ length: 20 }, (_, i) => 0.4 / (i + 1)); // courbe du site : 0,4 en position 1

describe("courbe de CTR", () => {
  it("courbe par défaut : 20 points issus de la courbe de marché", () => {
    expect(DEFAULT_CTR_CURVE).toHaveLength(20);
    expect(DEFAULT_CTR_CURVE[0]).toBe(0.3);
    expect(DEFAULT_CTR_CURVE[2]).toBe(0.1);
  });
  it("parseCtrCurve : valide, ou null sans exception", () => {
    expect(parseCtrCurve(JSON.stringify(CURVE))).toEqual(CURVE);
    expect(parseCtrCurve("pas du json")).toBeNull();
    expect(parseCtrCurve("[0.1,0.2]")).toBeNull();
    expect(parseCtrCurve(JSON.stringify([...CURVE.slice(0, 19), 2]))).toBeNull();
    expect(parseCtrCurve(JSON.stringify([...CURVE.slice(0, 19), "a"]))).toBeNull();
    expect(parseCtrCurve('{"a":1}')).toBeNull();
    expect(parseCtrCurve(null)).toBeNull();
    expect(parseCtrCurve("")).toBeNull();
  });
  it("ctrAtPosition : courbe du site 1 à 20, marché au-delà, 0 hors bornes", () => {
    expect(ctrAtPosition(CURVE, 1)).toBeCloseTo(0.4);
    expect(ctrAtPosition(CURVE, 2.4)).toBeCloseTo(0.2);
    expect(ctrAtPosition(null, 3)).toBe(0.1);
    expect(ctrAtPosition(CURVE, 30)).toBe(0.003);
    expect(ctrAtPosition(CURVE, 0)).toBe(0);
    expect(ctrAtPosition(CURVE, Number.NaN)).toBe(0);
  });
});

describe("règle de la clé de dédoublonnage", () => {
  it("extrait la règle, null pour les autres clés", () => {
    expect(ruleOfDedupKey("idea:site1:striking-distance:mon%20mot")).toBe("striking-distance");
    expect(ruleOfDedupKey("news:abc")).toBeNull();
    expect(ruleOfDedupKey("")).toBeNull();
    expect(ruleOfDedupKey(null)).toBeNull();
  });
});

describe("gain de clics par règle", () => {
  it("striking-distance : impressions × (CTR position 3 − CTR actuel), ramené à 30 jours", () => {
    // 1000 impressions, 20 clics (2 %), fenêtre de 28 jours : 1000 × (0,10 − 0,02) × 30/28
    const g = estimateGainClicks("striking-distance", { impressions: 1000, clics: 20, position_moyenne: 8, periode_jours: 28 }, null);
    expect(g).toBeCloseTo(80 * (30 / 28), 6);
  });
  it("striking-distance : courbe du site et position visée de la justification", () => {
    const g = estimateGainClicks("striking-distance", { impressions: 300, clics: 0, position_visee: 2, periode_jours: 30 }, CURVE);
    expect(g).toBeCloseTo(300 * 0.2, 6);
  });
  it("striking-distance : CTR actuel déjà meilleur que la cible, gain 0 ; sans impressions, null", () => {
    expect(estimateGainClicks("striking-distance", { impressions: 100, clics: 50 }, null)).toBe(0);
    expect(estimateGainClicks("striking-distance", { clics: 5 }, null)).toBeNull();
  });
  it("striking-distance : CTR actuel pris de ctr_pct quand les clics manquent", () => {
    const g = estimateGainClicks("striking-distance", { impressions: 1000, ctr_pct: 2, periode_jours: 30 }, null);
    expect(g).toBeCloseTo(80, 6);
  });
  it("low-ctr : impressions × (CTR attendu à la position − CTR actuel)", () => {
    const g = estimateGainClicks("low-ctr", { impressions: 2000, clics: 10, position_moyenne: 3, periode_jours: 30 }, null);
    expect(g).toBeCloseTo(2000 * (0.1 - 0.005), 6);
  });
  it("low-ctr : repli sur ctr_attendu_pct sans position, null sans aucun des deux", () => {
    expect(estimateGainClicks("low-ctr", { impressions: 1000, clics: 10, ctr_attendu_pct: 3, periode_jours: 30 }, null)).toBeCloseTo(20, 6);
    expect(estimateGainClicks("low-ctr", { impressions: 1000, clics: 10 }, null)).toBeNull();
  });
  it("cannibalization : gain de deux positions", () => {
    expect(CANNIBALIZATION_POSITIONS_GAINED).toBe(2);
    const g = estimateGainClicks("cannibalization", { impressions: 1000, position_moyenne: 6, periode_jours: 30 }, null);
    expect(g).toBeCloseTo(1000 * (0.07 - 0.04), 6);
    expect(estimateGainClicks("cannibalization", { impressions: 1000 }, null)).toBeNull();
  });
  it("serp-feature-gap : 2 % du volume cumulé ; volume inconnu non estimable", () => {
    expect(estimateGainClicks("serp-feature-gap", { volume_cumule: 5000 }, null)).toBeCloseTo(100, 6);
    expect(estimateGainClicks("serp-feature-gap", { volume_cumule: null }, null)).toBeNull();
  });
  it("tracked-keyword-without-document : volume × (CTR à la cible par paliers − CTR actuel)", () => {
    const g = (position_actuelle: number | null, volume_mensuel: number | null = 1000) =>
      estimateGainClicks("tracked-keyword-without-document", { volume_mensuel, position_actuelle }, null);
    expect(g(null)).toBeCloseTo(18, 6);
    expect(g(null)).toBeCloseTo(1000 * ctrAtPosition(null, 10), 9);
    expect(g(7, 1900)).toBeCloseTo(1900 * (ctrAtPosition(null, 3) - ctrAtPosition(null, 7)), 9);
    expect(g(7, 1900)).toBeGreaterThan(0);
    expect(g(3)).toBeCloseTo(1000 * (ctrAtPosition(null, 1) - ctrAtPosition(null, 3)), 9);
    expect(g(3)).toBeGreaterThan(0);
    expect(g(1)).toBe(0);
    expect(g(15, 1900)).toBe(1900 * (ctrAtPosition(null, 10) - ctrAtPosition(null, 15)));
    expect(g(null, null)).toBeNull();
  });
  it("trackedKeywordTargetPosition : paliers sur la position arrondie", () => {
    const t = trackedKeywordTargetPosition;
    expect([t(null), t(Number.NaN), t(0.4), t(0)]).toEqual([10, 10, 10, 10]);
    expect([t(10), t(4), t(10.4), t(3.6)]).toEqual([3, 3, 3, 3]);
    expect([t(3.4), t(3), t(2), t(1.5)]).toEqual([1, 1, 1, 1]);
    expect([t(10.6), t(11), t(15), t(40)]).toEqual([10, 10, 10, 10]);
    expect([t(1), t(1.4), t(0.6)]).toEqual([null, null, null]);
    // 3,4 est lu en 3 par la courbe : le gain n'est pas faussement nul.
    expect(estimateGainClicks("tracked-keyword-without-document", { volume_mensuel: 1000, position_actuelle: 3.4 }, null)).toBeGreaterThan(0);
    expect(estimateGainClicks("tracked-keyword-without-document", { volume_mensuel: 1000, position_actuelle: 1.4 }, null)).toBe(0);
  });
  it("low-engagement : sessions × moitié de l'écart de conversion", () => {
    const g = estimateGainClicks("low-engagement", { sessions: 2000, taux_conversion_page_pct: 1, taux_conversion_site_pct: 3, periode_jours: 30 }, null);
    expect(g).toBeCloseTo(2000 * 0.02 * 0.5, 6);
    expect(estimateGainClicks("low-engagement", { sessions: 2000, taux_conversion_page_pct: 4, taux_conversion_site_pct: 3 }, null)).toBe(0);
    expect(estimateGainClicks("low-engagement", { sessions: 2000 }, null)).toBeNull();
  });
  it("règles sans chiffre de trafic : gain 0", () => {
    for (const rule of NO_TRAFFIC_RULES) expect(estimateGainClicks(rule, { occurrences: 12 }, null)).toBe(0);
  });
  it("règle inconnue ou absente : null", () => {
    expect(estimateGainClicks("autre", { impressions: 5000 }, null)).toBeNull();
    expect(estimateGainClicks(null, { impressions: 5000 }, null)).toBeNull();
  });
  it("valeurs non numériques ou absurdes : jamais NaN ni négatif", () => {
    const g = estimateGainClicks("striking-distance", { impressions: Number.NaN, clics: "a" as unknown as number }, null);
    expect(g).toBeNull();
    const h = estimateGainClicks("striking-distance", { impressions: -50, clics: 0 }, null);
    expect(h).toBe(0);
    const w = estimateGainClicks("striking-distance", { impressions: 100, periode_jours: -3 }, null);
    expect(Number.isFinite(w)).toBe(true);
  });
});

describe("effort", () => {
  it("diviseurs 1, 2 et 4", () => {
    expect(EFFORT_DIVISORS).toEqual({ small: 1, medium: 2, large: 4 });
  });
  it("table par règle", () => {
    expect(effortOf("low-ctr")).toBe("small");
    expect(effortOf("broken-internal-links")).toBe("small");
    expect(effortOf("striking-distance")).toBe("medium");
    expect(effortOf("orphan-pages")).toBe("medium");
    expect(effortOf("tracked-keyword-without-document")).toBe("large");
    expect(effortOf("tracked-keyword-without-document", null)).toBe("large");
    expect(effortOf("tracked-keyword-without-document", "  ")).toBe("large");
    expect(effortOf("tracked-keyword-without-document", "/location")).toBe("medium");
    expect(effortOf("low-ctr", "/location")).toBe("small");
    expect(effortOf("serp-feature-gap")).toBe("large");
  });
  it("règle inconnue ou héritée de Object : effort moyen", () => {
    expect(effortOf("inconnue")).toBe(DEFAULT_EFFORT);
    expect(effortOf("toString")).toBe(DEFAULT_EFFORT);
    expect(effortOf(null)).toBe("medium");
  });
  it("toutes les règles connues ont un effort valide", () => {
    for (const v of Object.values(EFFORT_BY_RULE)) expect(Object.keys(EFFORT_DIVISORS)).toContain(v);
  });
});

describe("valeur d'un résultat", () => {
  it("sans objectif : 1, source par défaut", () => {
    expect(resolveValuePerResult("/a", [])).toEqual({ value: DEFAULT_VALUE_PER_RESULT, source: "default", currency: null });
  });
  it("objectif de la page : exact, ou dossier parent, le plus précis l'emporte", () => {
    const goals = [goal({ pagePath: "/blog", valuePerResult: 5 }), goal({ pagePath: "/blog/audit", valuePerResult: 50 }), goal({ pagePath: "/", valuePerResult: 7 })];
    expect(resolveValuePerResult("https://ex.com/blog/audit/?x=1#h", goals).value).toBe(50);
    expect(resolveValuePerResult("/blog/autre", goals).value).toBe(5);
    expect(resolveValuePerResult("/BLOG", goals).value).toBe(5);
    expect(resolveValuePerResult("/", goals).value).toBe(7);
  });
  it("sans objectif pour la page : moyenne des objectifs actifs valorisés", () => {
    const goals = [goal({ valuePerResult: 10 }), goal({ valuePerResult: 30, pagePath: "/x" }), goal({ valuePerResult: null }), goal({ valuePerResult: 99, enabled: false }), goal({ valuePerResult: 0 })];
    expect(resolveValuePerResult("/autre", goals)).toEqual({ value: 20, source: "goal", currency: "XOF" });
    expect(resolveValuePerResult(null, goals).value).toBe(20);
  });
  it("monnaies différentes : aucune monnaie affichée", () => {
    expect(resolveValuePerResult(null, [goal({ currency: "XOF" }), goal({ currency: "EUR" })]).currency).toBeNull();
  });
  it("la racine d'un objectif ne couvre pas toutes les pages", () => {
    const r = resolveValuePerResult("/blog", [goal({ pagePath: "/", valuePerResult: 7 }), goal({ pagePath: "/contact", valuePerResult: 1 })]);
    expect(r.value).toBe(4); // moyenne, pas l'objectif de la racine
  });
  it("normalizePagePath", () => {
    expect(normalizePagePath("https://ex.com")).toBe("/");
    expect(normalizePagePath("blog/")).toBe("/blog");
    expect(normalizePagePath("")).toBeNull();
    expect(normalizePagePath(null)).toBeNull();
  });
});

describe("computeOpportunity : mot-clé suivi sans document", () => {
  const rationale = { volume_mensuel: 1000, position_actuelle: 21 };
  it("avec page cible : effort moyen (optimiser une page existante)", () => {
    const r = computeOpportunity({ rule: "tracked-keyword-without-document", page: "/location", rationale });
    expect(r.effort).toBe("medium");
    expect(r.effortDivisor).toBe(2);
  });
  it("sans page cible : effort grand (créer un contenu), score deux fois plus bas à gain égal", () => {
    const withPage = computeOpportunity({ rule: "tracked-keyword-without-document", page: "/location", rationale });
    const noPage = computeOpportunity({ rule: "tracked-keyword-without-document", page: null, rationale });
    expect(noPage.effort).toBe("large");
    expect(noPage.gainClicks).toBe(withPage.gainClicks);
    expect((withPage.score ?? 0)).toBeGreaterThan(noPage.score ?? 0);
  });
});

describe("computeOpportunity", () => {
  const striking = { rule: "striking-distance", page: "/blog/audit", rationale: { impressions: 1200, clics: 12, periode_jours: 30 } };
  it("score = gain × valeur ÷ effort, arrondi à 0,1", () => {
    // gain = 1200 × (0,10 − 0,01) = 108 ; effort moyen (2) ; valeur 1
    const r = computeOpportunity(striking);
    expect(r).toEqual({ score: 54, gainClicks: 108, valuePerResult: 1, valueSource: "default", currency: null, effort: "medium", effortDivisor: 2 });
  });
  it("avec un objectif métier sur la page", () => {
    const r = computeOpportunity(striking, { goals: [goal({ pagePath: "/blog/audit", valuePerResult: 2.5 })], curve: null });
    expect(r.valueSource).toBe("goal");
    expect(r.currency).toBe("XOF");
    expect(r.score).toBe(135);
  });
  it("effort petit : pas de division", () => {
    const r = computeOpportunity({ rule: "low-ctr", page: null, rationale: { impressions: 1000, clics: 0, position_moyenne: 1, periode_jours: 30 } });
    expect(r.effort).toBe("small");
    expect(r.score).toBe(300);
  });
  it("effort grand : division par 4", () => {
    const r = computeOpportunity({ rule: "serp-feature-gap", page: null, rationale: { volume_cumule: 4000 } });
    expect(r.effortDivisor).toBe(4);
    expect(r.gainClicks).toBe(80);
    expect(r.score).toBe(20);
  });
  it("courbe du site utilisée", () => {
    const r = computeOpportunity(striking, { goals: [], curve: CURVE });
    // CTR position 3 de la courbe du site = 0,4/3
    expect(r.gainClicks).toBeCloseTo(Math.round(1200 * (0.4 / 3 - 0.01) * 10) / 10, 6);
  });
  it("règle d'audit : score 0, pas null", () => {
    const r = computeOpportunity({ rule: "audit-issue", page: null, rationale: { occurrences: 4 } });
    expect(r.score).toBe(0);
    expect(r.gainClicks).toBe(0);
  });
  it("règle inconnue : score null, effort moyen", () => {
    const r = computeOpportunity({ rule: null, page: null, rationale: {} });
    expect(r.score).toBeNull();
    expect(r.gainClicks).toBeNull();
    expect(r.effort).toBe("medium");
  });
  it("jamais NaN, infini ni négatif, même avec des objectifs absurdes", () => {
    const goals = [goal({ valuePerResult: Number.NaN }), goal({ valuePerResult: Number.POSITIVE_INFINITY }), goal({ valuePerResult: -4 })];
    const r = computeOpportunity(striking, { goals, curve: null });
    expect(r.score).toBe(54);
    for (const rule of ["striking-distance", "low-ctr", "cannibalization", "serp-feature-gap", "low-engagement", "audit-issue", "x"]) {
      const o = computeOpportunity({ rule, page: "/", rationale: { impressions: Number.NaN, volume_cumule: -1, sessions: Number.POSITIVE_INFINITY } });
      if (o.score !== null) expect(Number.isFinite(o.score) && o.score >= 0).toBe(true);
    }
  });
});

describe("computeOpportunity : mot-clé suivi par paliers, score", () => {
  const run = (position_actuelle: number | null, volume_mensuel = 1900) =>
    computeOpportunity({ rule: "tracked-keyword-without-document", page: "/location", rationale: { volume_mensuel, position_actuelle } });
  it("positions 1, 3, 5, 7, 10 : score > 0 sauf en position 1", () => {
    expect(run(1).gainClicks).toBe(0);
    expect(run(1).score).toBe(0);
    for (const p of [3, 5, 7, 10]) {
      expect(run(p).score, `position ${p}`).toBeGreaterThan(0);
    }
  });
  it("position 7 : gain chiffré attendu", () => {
    const expected = Math.round(1900 * (ctrAtPosition(null, 3) - ctrAtPosition(null, 7)) * 10) / 10;
    expect(run(7).gainClicks).toBe(expected);
  });
});

describe("computeOpportunity : gain réel positif arrondi à 0", () => {
  it("garde la valeur non arrondie, score arrondi à 0", () => {
    // 0,03 clic : volume 3 × (CTR position 10 − 0) ≈ 0,054 → on prend un volume qui donne ≈ 0,03.
    const volume = 0.03 / ctrAtPosition(null, 10);
    const r = computeOpportunity({ rule: "tracked-keyword-without-document", page: "/p", rationale: { volume_mensuel: volume, position_actuelle: null } });
    expect(r.gainClicks).toBeGreaterThan(0);
    expect(r.gainClicks).toBeLessThan(0.05);
    expect(r.score).toBe(0);
  });
  it("un gain arrondi non nul reste arrondi à 0,1", () => {
    expect(computeOpportunity({ rule: "serp-feature-gap", page: null, rationale: { volume_cumule: 6 } }).gainClicks).toBe(0.1);
  });
});

