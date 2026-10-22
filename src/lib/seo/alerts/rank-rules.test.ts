import { describe, expect, it } from "vitest";
import {
  conditionHolds,
  digestStats,
  evaluateCompetitorAhead,
  evaluateCustomRules,
  evaluateDigest,
  evaluateLeaveTop10,
  evaluatePositionDrop,
  normalizeDomain,
  parseOpenKey,
  priorityPairs,
  pendingKey,
  stillHolds,
  type RankPair,
  type RankRuleContext,
} from "./rank-rules";
import type { OpenAlertRef } from "./eval-types";
import { competitorAheadKey, customAlertKey, digestKey, leaveTop10Key, positionDropKey, type SeoAlertRuleDto } from "./types";

const WEEK = "2026-10-19";
const PREV = "2026-10-12";
const CTX: RankRuleContext = { siteId: "s1", priorityTag: "prioritaire", positionDropPlaces: 5 };

function pair(over: Partial<RankPair> & { keywordId: string }): RankPair {
  return {
    query: over.keywordId,
    device: "mobile",
    tags: [],
    page: null,
    weekStart: WEEK,
    previousWeek: PREV,
    hasPrevious: true,
    position: null,
    previousPosition: null,
    url: null,
    ...over,
  };
}

function rule(over: Partial<SeoAlertRuleDto> & { id: string }): SeoAlertRuleDto {
  return {
    siteId: "s1",
    name: "Ma règle",
    target: "keyword",
    keywordId: "k1",
    tag: null,
    condition: "drop",
    threshold: 3,
    device: null,
    enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

describe("position_drop", () => {
  it("alerte à la perte exacte du seuil, pas en dessous", () => {
    const out = evaluatePositionDrop([pair({ keywordId: "a", previousPosition: 4, position: 9 }), pair({ keywordId: "b", previousPosition: 4, position: 8 })], CTX);
    expect(out.map((c) => c.subject)).toEqual(["a"]);
    expect(out[0].kind).toBe("position_drop");
    expect(out[0].severity).toBe("warning");
    expect(out[0].dedupKey).toBe(positionDropKey({ siteId: "s1", keywordId: "a", device: "mobile", weekStart: WEEK }));
    expect(out[0].detail).toMatchObject({ before: 4, after: 9, unit: "place", device: "mobile", keyword: "a" });
  });

  it("ignore un mot-clé qui n'était pas dans le top 10 ou qui est nouveau", () => {
    const out = evaluatePositionDrop(
      [pair({ keywordId: "a", previousPosition: 11, position: 40 }), pair({ keywordId: "b", previousPosition: null, position: 40 }), pair({ keywordId: "c", hasPrevious: false, previousWeek: null, previousPosition: null, position: 50 })],
      CTX,
    );
    expect(out).toEqual([]);
  });

  it("non classé vaut 100 et passe en critique", () => {
    const out = evaluatePositionDrop([pair({ keywordId: "a", previousPosition: 10, position: null })], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("critical");
    expect(out[0].detail.after).toBeNull();
  });

  it("critique quand la perte atteint 3 fois le seuil", () => {
    const warn = evaluatePositionDrop([pair({ keywordId: "a", previousPosition: 2, position: 16 })], CTX);
    const crit = evaluatePositionDrop([pair({ keywordId: "a", previousPosition: 2, position: 17 })], CTX);
    expect(warn[0].severity).toBe("warning");
    expect(crit[0].severity).toBe("critical");
  });

  it("une alerte par appareil et idempotence", () => {
    const pairs = [pair({ keywordId: "a", previousPosition: 3, position: 12 }), pair({ keywordId: "a", device: "desktop", previousPosition: 3, position: 12 })];
    const a = evaluatePositionDrop(pairs, CTX);
    const b = evaluatePositionDrop([...pairs].reverse(), CTX);
    expect(a).toHaveLength(2);
    expect(new Set(a.map((c) => c.dedupKey)).size).toBe(2);
    expect(b.map((c) => c.dedupKey)).toEqual(a.map((c) => c.dedupKey));
  });

  it("un mot-clé qui gagne ne déclenche rien", () => {
    expect(evaluatePositionDrop([pair({ keywordId: "a", previousPosition: 9, position: 2 })], CTX)).toEqual([]);
  });
});

describe("priorityPairs", () => {
  it("garde les mots-clés étiquetés quand il y en a", () => {
    const pairs = [pair({ keywordId: "a", tags: ["prioritaire"], previousPosition: 20 }), pair({ keywordId: "b", previousPosition: 3 })];
    expect(priorityPairs(pairs, CTX).map((p) => p.keywordId)).toEqual(["a"]);
  });
  it("repli sur le top 10 précédent quand aucun mot-clé n'est étiqueté", () => {
    const pairs = [pair({ keywordId: "a", previousPosition: 20 }), pair({ keywordId: "b", previousPosition: 3 }), pair({ keywordId: "c", hasPrevious: false, previousWeek: null })];
    expect(priorityPairs(pairs, CTX).map((p) => p.keywordId)).toEqual(["b"]);
  });
  it("respecte l'indication hasTaggedKeywords fournie par la lecture", () => {
    const pairs = [pair({ keywordId: "b", previousPosition: 3 })];
    expect(priorityPairs(pairs, { ...CTX, hasTaggedKeywords: true })).toEqual([]);
  });
});

describe("leave_top10", () => {
  const tagged = (over: Partial<RankPair> & { keywordId: string }) => pair({ tags: ["prioritaire"], ...over });
  it("alerte quand un prioritaire quitte le top 10", () => {
    const out = evaluateLeaveTop10([tagged({ keywordId: "a", previousPosition: 10, position: 11 })], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("warning");
    expect(out[0].dedupKey).toBe(leaveTop10Key({ siteId: "s1", keywordId: "a", device: "mobile", weekStart: WEEK }));
  });
  it("critique s'il n'est plus classé du tout", () => {
    expect(evaluateLeaveTop10([tagged({ keywordId: "a", previousPosition: 4, position: null })], CTX)[0].severity).toBe("critical");
  });
  it("rien s'il reste dans le top 10, s'il était déjà dehors ou s'il est nouveau", () => {
    const out = evaluateLeaveTop10(
      [
        tagged({ keywordId: "a", previousPosition: 4, position: 10 }),
        tagged({ keywordId: "b", previousPosition: 11, position: 30 }),
        tagged({ keywordId: "c", hasPrevious: false, previousWeek: null }),
      ],
      CTX,
    );
    expect(out).toEqual([]);
  });
  it("ignore les mots-clés non prioritaires quand d'autres le sont", () => {
    const out = evaluateLeaveTop10([tagged({ keywordId: "a", previousPosition: 4, position: 4 }), pair({ keywordId: "b", previousPosition: 4, position: 30 })], CTX);
    expect(out).toEqual([]);
  });
  it("sans étiquette, s'applique aux mots-clés du top 10 précédent", () => {
    expect(evaluateLeaveTop10([pair({ keywordId: "b", previousPosition: 4, position: 30 })], CTX)).toHaveLength(1);
  });
});

describe("competitor_ahead", () => {
  const withComp = (current: Record<string, number | null>, previous: Record<string, number | null> | null, over: Partial<RankPair> = {}) =>
    pair({ keywordId: "a", tags: ["prioritaire"], previousPosition: 5, position: 5, competitors: { current, previous }, ...over });

  it("alerte quand le concurrent passe devant", () => {
    const out = evaluateCompetitorAhead([withComp({ "rival.com": 3 }, { "rival.com": 8 })], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].dedupKey).toBe(competitorAheadKey({ siteId: "s1", keywordId: "a", device: "mobile", domain: "rival.com", weekStart: WEEK }));
    expect(out[0].severity).toBe("warning");
    expect(out[0].detail).toMatchObject({ before: 8, after: 3 });
  });
  it("alerte quand le concurrent n'était pas présent avant", () => {
    expect(evaluateCompetitorAhead([withComp({ "rival.com": 3 }, { "rival.com": null })], CTX)).toHaveLength(1);
  });
  it("pas d'alerte s'il était déjà devant la semaine d'avant", () => {
    expect(evaluateCompetitorAhead([withComp({ "rival.com": 3 }, { "rival.com": 2 })], CTX)).toEqual([]);
  });
  it("égalité de rang ou concurrent derrière : pas devant", () => {
    expect(evaluateCompetitorAhead([withComp({ "rival.com": 5 }, { "rival.com": null })], CTX)).toEqual([]);
    expect(evaluateCompetitorAhead([withComp({ "rival.com": 9 }, { "rival.com": null })], CTX)).toEqual([]);
  });
  it("site non classé : tout concurrent classé est devant", () => {
    const out = evaluateCompetitorAhead([withComp({ "rival.com": 99 }, { "rival.com": null }, { position: null, previousPosition: 6 })], CTX);
    expect(out).toHaveLength(1);
  });
  it("sans résultats précédents exploitables ou sans relevé précédent : rien", () => {
    expect(evaluateCompetitorAhead([withComp({ "rival.com": 3 }, null)], CTX)).toEqual([]);
    expect(evaluateCompetitorAhead([withComp({ "rival.com": 3 }, { "rival.com": null }, { hasPrevious: false, previousWeek: null, previousPosition: null })], CTX)).toEqual([]);
    expect(evaluateCompetitorAhead([pair({ keywordId: "a", tags: ["prioritaire"], previousPosition: 5, position: 5 })], CTX)).toEqual([]);
  });
  it("une alerte par concurrent", () => {
    const out = evaluateCompetitorAhead([withComp({ "a.com": 1, "b.com": 2, "c.com": 20 }, { "a.com": null, "b.com": null, "c.com": null })], CTX);
    expect(out).toHaveLength(2);
  });
});

describe("règles personnalisées", () => {
  it("conditionHolds : seuils exacts et non classé = 100", () => {
    expect(conditionHolds("drop", 3, 5, 8)).toBe(true);
    expect(conditionHolds("drop", 3, 5, 7)).toBe(false);
    expect(conditionHolds("drop", 3, 97, null)).toBe(true);
    expect(conditionHolds("gain", 3, 8, 5)).toBe(true);
    expect(conditionHolds("gain", 3, 8, 6)).toBe(false);
    expect(conditionHolds("gain", 50, null, 50)).toBe(true);
    expect(conditionHolds("enter_top", 10, 11, 10)).toBe(true);
    expect(conditionHolds("enter_top", 10, null, 10)).toBe(true);
    expect(conditionHolds("enter_top", 10, 10, 3)).toBe(false);
    expect(conditionHolds("enter_top", 100, null, null)).toBe(false);
    expect(conditionHolds("leave_top", 10, 10, 11)).toBe(true);
    expect(conditionHolds("leave_top", 10, 10, null)).toBe(true);
    expect(conditionHolds("leave_top", 10, 11, 30)).toBe(false);
  });

  it("cible « mot-clé » : les deux appareils si device est nul, un seul sinon", () => {
    const pairs = [pair({ keywordId: "k1", previousPosition: 2, position: 9 }), pair({ keywordId: "k1", device: "desktop", previousPosition: 2, position: 9 }), pair({ keywordId: "k2", previousPosition: 2, position: 9 })];
    const both = evaluateCustomRules(pairs, [rule({ id: "r1" })], CTX);
    expect(both).toHaveLength(2);
    expect(both[0].ruleId).toBe("r1");
    expect(both[0].kind).toBe("custom");
    expect(both[0].title).toContain("Ma règle");
    expect(both[0].title).toContain("Perd 3 places ou plus");
    expect(both.map((c) => c.dedupKey)).toContain(customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "desktop", weekStart: WEEK }));
    const one = evaluateCustomRules(pairs, [rule({ id: "r1", device: "desktop" })], CTX);
    expect(one).toHaveLength(1);
  });

  it("cible « étiquette » : tous les mots-clés portant l'étiquette", () => {
    const pairs = [
      pair({ keywordId: "k1", tags: ["blog"], previousPosition: 30, position: 8 }),
      pair({ keywordId: "k2", tags: ["blog", "x"], previousPosition: 30, position: 8 }),
      pair({ keywordId: "k3", tags: ["autre"], previousPosition: 30, position: 8 }),
    ];
    const out = evaluateCustomRules(pairs, [rule({ id: "r2", target: "tag", keywordId: null, tag: "Blog", condition: "gain", threshold: 10 })], CTX);
    expect(out.map((c) => c.subject)).toEqual(["k1", "k2"]);
    expect(out[0].severity).toBe("info");
  });

  it("aucun mot-clé ne porte l'étiquette : aucune alerte", () => {
    expect(evaluateCustomRules([pair({ keywordId: "k1", previousPosition: 2, position: 20 })], [rule({ id: "r", target: "tag", keywordId: null, tag: "vide" })], CTX)).toEqual([]);
  });

  it("règle orpheline (mot-clé inconnu), inactive ou d'un autre site : ignorée", () => {
    const pairs = [pair({ keywordId: "k1", previousPosition: 2, position: 20 })];
    expect(evaluateCustomRules(pairs, [rule({ id: "r", keywordId: "disparu" })], CTX)).toEqual([]);
    expect(evaluateCustomRules(pairs, [rule({ id: "r", enabled: false })], CTX)).toEqual([]);
    expect(evaluateCustomRules(pairs, [rule({ id: "r", siteId: "autre" })], CTX)).toEqual([]);
  });

  it("mot-clé nouveau : aucune alerte, même pour enter_top", () => {
    const p = pair({ keywordId: "k1", hasPrevious: false, previousWeek: null, previousPosition: null, position: 3 });
    expect(evaluateCustomRules([p], [rule({ id: "r", condition: "enter_top", threshold: 10 })], CTX)).toEqual([]);
  });

  it("enter_top, leave_top et gravités", () => {
    const enter = evaluateCustomRules([pair({ keywordId: "k1", previousPosition: 14, position: 10 })], [rule({ id: "r", condition: "enter_top", threshold: 10 })], CTX);
    const leave = evaluateCustomRules([pair({ keywordId: "k1", previousPosition: 10, position: null })], [rule({ id: "r", condition: "leave_top", threshold: 10 })], CTX);
    expect(enter[0].severity).toBe("info");
    expect(leave[0].severity).toBe("warning");
  });
});

describe("récapitulatif", () => {
  const pairs = [
    pair({ keywordId: "a", previousPosition: 5, position: 2 }),
    pair({ keywordId: "b", previousPosition: 9, position: 10 }),
    pair({ keywordId: "c", previousPosition: 30, position: 15 }),
    pair({ keywordId: "d", previousPosition: 12, position: null }),
    pair({ keywordId: "e", previousPosition: null, position: 40 }),
    pair({ keywordId: "f", hasPrevious: false, previousWeek: null, previousPosition: null, position: 1 }),
    pair({ keywordId: "g", previousPosition: 3, position: 3 }),
  ];

  it("compte la répartition, les gains et les pertes", () => {
    expect(digestStats(pairs)).toEqual({ total: 7, top3: 3, top10: 1, top100: 2, notRanked: 1, gains: 3, losses: 2 });
  });

  it("produit un candidat info avec les meilleurs gains et pires pertes", () => {
    const c = evaluateDigest(pairs, { siteId: "s1", weekStart: WEEK });
    expect(c).not.toBeNull();
    expect(c?.kind).toBe("digest");
    expect(c?.severity).toBe("info");
    expect(c?.dedupKey).toBe(digestKey({ siteId: "s1", weekStart: WEEK }));
    const items = c?.detail.items ?? [];
    expect(items.map((i) => i.label)).toEqual(["Gain : e", "Gain : c", "Gain : a", "Perte : d", "Perte : b"]);
    expect(items[0]).toMatchObject({ before: null, after: 40 });
  });

  it("limite à 5 gains et 5 pertes", () => {
    const many = Array.from({ length: 8 }, (_, i) => pair({ keywordId: `g${i}`, previousPosition: 20 + i, position: 10 })).concat(
      Array.from({ length: 8 }, (_, i) => pair({ keywordId: `p${i}`, previousPosition: 3, position: 10 + i })),
    );
    expect(evaluateDigest(many, { siteId: "s1", weekStart: WEEK })?.detail.items).toHaveLength(10);
  });

  it("rien sans relevé de la semaine demandée", () => {
    expect(evaluateDigest(pairs, { siteId: "s1", weekStart: "2026-10-26" })).toBeNull();
    expect(evaluateDigest([], { siteId: "s1", weekStart: WEEK })).toBeNull();
  });
});

describe("stillHolds", () => {
  const open = (kind: OpenAlertRef["kind"], dedupKey: string, detail: OpenAlertRef["detail"] = {}, ruleId: string | null = null): OpenAlertRef => ({ dedupKey, kind, subject: "a", detail, ruleId });
  const OLD = "2026-10-12";
  const ctx = { positionDropPlaces: 5 };

  it("lit les clés", () => {
    expect(parseOpenKey(positionDropKey({ siteId: "s1", keywordId: "k1", device: "mobile", weekStart: OLD }), "position_drop")).toEqual({ keywordId: "k1", device: "mobile", extra: null });
    expect(parseOpenKey(competitorAheadKey({ siteId: "s1", keywordId: "k1", device: "desktop", domain: "Rival.COM", weekStart: OLD }), "competitor_ahead")).toEqual({ keywordId: "k1", device: "desktop", extra: "rival.com" });
    expect(parseOpenKey(customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "desktop", weekStart: OLD }), "custom")).toEqual({ keywordId: "k1", device: "desktop", extra: "r1" });
    expect(parseOpenKey("seo:position_drop:s1", "position_drop")).toBeNull();
    expect(parseOpenKey(leaveTop10Key({ siteId: "s1", keywordId: "k1", device: "mobile", weekStart: OLD }), "position_drop")).toBeNull();
  });

  it("position_drop : vraie tant que la position reste au moins N places sous l'ancienne", () => {
    const key = positionDropKey({ siteId: "s1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const o = open("position_drop", key, { before: 4, after: 9 });
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 9 })], ctx)).toBe(true);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: null })], ctx)).toBe(true);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 8 })], ctx)).toBe(false);
    expect(stillHolds(o, [pair({ keywordId: "k1", device: "desktop", position: 20 })], ctx)).toBe(false);
    expect(stillHolds(o, [], ctx)).toBe(false);
    expect(stillHolds(open("position_drop", key, {}), [pair({ keywordId: "k1", position: 50 })], ctx)).toBe(false);
    // Pas de relevé cette semaine pour un mot-clé encore suivi : donnée manquante, l'alerte est gardée.
    expect(stillHolds(o, [], { ...ctx, pending: new Set([pendingKey("k1", "mobile")]) })).toBe(true);
    expect(stillHolds(o, [], { ...ctx, pending: new Set([pendingKey("k1", "desktop"), pendingKey("k2", "mobile")]) })).toBe(false);
    // Relevé présent et condition fausse : résolue, même si le couple figure par erreur dans « pending ».
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 8 })], { ...ctx, pending: new Set([pendingKey("k1", "mobile")]) })).toBe(false);
  });

  it("leave_top10 : vraie tant que le mot-clé est hors du top 10", () => {
    const o = open("leave_top10", leaveTop10Key({ siteId: "s1", keywordId: "k1", device: "mobile", weekStart: OLD }));
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 11 })], ctx)).toBe(true);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: null })], ctx)).toBe(true);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 10 })], ctx)).toBe(false);
  });

  it("competitor_ahead : vraie tant que le concurrent reste devant", () => {
    const o = open("competitor_ahead", competitorAheadKey({ siteId: "s1", keywordId: "k1", device: "mobile", domain: "rival.com", weekStart: OLD }));
    const p = (comp: number | null, position: number | null) => pair({ keywordId: "k1", position, competitors: { current: { "rival.com": comp }, previous: null } });
    expect(stillHolds(o, [p(3, 5)], ctx)).toBe(true);
    expect(stillHolds(o, [p(5, 5)], ctx)).toBe(false);
    expect(stillHolds(o, [p(null, 5)], ctx)).toBe(false);
    expect(stillHolds(o, [p(50, null)], ctx)).toBe(true);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 5 })], ctx)).toBe(false);
    // Résultats du relevé courant absents : gardée tant que le mot-clé reste prioritaire.
    const prio = { priorityTag: "prioritaire", hasTaggedKeywords: true };
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 5, tags: ["prioritaire"] })], { ...ctx, priority: prio })).toBe(true);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 5, tags: ["autre"] })], { ...ctx, priority: prio })).toBe(false);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 5, tags: ["prioritaire"] })], ctx)).toBe(false);
    expect(stillHolds(o, [pair({ keywordId: "k1", position: 5, competitors: { current: { "autre.com": 1 }, previous: null } })], ctx)).toBe(false);
  });

  it("custom : sans relevé cette semaine, gardée seulement si la règle existe et est active", () => {
    const key = customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const o = open("custom", key, { before: 2 }, "r1");
    const pending = new Set([pendingKey("k1", "mobile")]);
    expect(stillHolds(o, [], { ...ctx, pending, rules: [rule({ id: "r1" })] })).toBe(true);
    expect(stillHolds(o, [], { ...ctx, pending, rules: [rule({ id: "r1", enabled: false })] })).toBe(false);
    expect(stillHolds(o, [], { ...ctx, pending, rules: [] })).toBe(false);
    expect(stillHolds(o, [], { ...ctx, rules: [rule({ id: "r1" })] })).toBe(false);
  });

  it("custom : drop, gain, enter_top, leave_top", () => {
    const key = customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const at = (position: number | null) => [pair({ keywordId: "k1", position })];
    const drop = open("custom", key, { before: 2 }, "r1");
    expect(stillHolds(drop, at(5), { ...ctx, rules: [rule({ id: "r1", condition: "drop", threshold: 3 })] })).toBe(true);
    expect(stillHolds(drop, at(4), { ...ctx, rules: [rule({ id: "r1", condition: "drop", threshold: 3 })] })).toBe(false);
    const gain = open("custom", key, { before: 20 }, "r1");
    expect(stillHolds(gain, at(10), { ...ctx, rules: [rule({ id: "r1", condition: "gain", threshold: 10 })] })).toBe(true);
    expect(stillHolds(gain, at(11), { ...ctx, rules: [rule({ id: "r1", condition: "gain", threshold: 10 })] })).toBe(false);
    const enter = open("custom", key, { before: 14, after: 9 }, "r1");
    expect(stillHolds(enter, at(10), { ...ctx, rules: [rule({ id: "r1", condition: "enter_top", threshold: 10 })] })).toBe(true);
    expect(stillHolds(enter, at(11), { ...ctx, rules: [rule({ id: "r1", condition: "enter_top", threshold: 10 })] })).toBe(false);
    const leave = open("custom", key, { before: 9, after: 14 }, "r1");
    expect(stillHolds(leave, at(null), { ...ctx, rules: [rule({ id: "r1", condition: "leave_top", threshold: 10 })] })).toBe(true);
    expect(stillHolds(leave, at(10), { ...ctx, rules: [rule({ id: "r1", condition: "leave_top", threshold: 10 })] })).toBe(false);
  });

  it("custom : règle disparue, inactive ou ne visant plus ce mot-clé : non gardée", () => {
    const key = customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const o = open("custom", key, { before: 2 }, "r1");
    const p = [pair({ keywordId: "k1", position: 50 })];
    expect(stillHolds(o, p, ctx)).toBe(false);
    expect(stillHolds(o, p, { ...ctx, rules: [rule({ id: "r1", enabled: false })] })).toBe(false);
    expect(stillHolds(o, p, { ...ctx, rules: [rule({ id: "r1", keywordId: "autre" })] })).toBe(false);
    expect(stillHolds(o, p, { ...ctx, rules: [rule({ id: "r1" })] })).toBe(true);
  });

  it("les récapitulatifs ne sont jamais gardés", () => {
    expect(stillHolds(open("digest", digestKey({ siteId: "s1", weekStart: OLD })), [pair({ keywordId: "k1" })], ctx)).toBe(false);
  });
});

describe("normalizeDomain", () => {
  it("retire protocole, www, chemin et point final", () => {
    expect(normalizeDomain(" HTTPS://www.Rival.com/page?x=1 ")).toBe("rival.com");
    expect(normalizeDomain("rival.com.")).toBe("rival.com");
  });
});
