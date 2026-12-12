import { describe, expect, it } from "vitest";
import {
  assessDecline,
  conditionHolds,
  digestStats,
  evaluateCompetitorAhead,
  evaluateCustomRules,
  evaluateDigest,
  evaluateLeaveTop10,
  evaluatePositionDrop,
  leftTop10,
  lostAtLeast,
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

const OLDER = "2026-10-05";
const OLDEST = "2026-09-28";

/** Paire dont la variation est recoupée : l'autre appareil a relevé les mêmes positions les deux semaines. */
function both(over: Partial<RankPair> & { keywordId: string }): RankPair {
  const p = pair(over);
  return {
    ...p,
    otherDevice: [
      { weekStart: p.weekStart, position: p.position },
      { weekStart: PREV, position: p.previousPosition },
    ],
  };
}

/** Paire construite depuis les relevés des deux appareils, du plus récent au plus ancien (semaines WEEK, PREV, OLDER, OLDEST). */
function series(keywordId: string, own: Array<number | null>, other: Array<number | null> = [], over: Partial<RankPair> = {}): RankPair {
  const weeks = [WEEK, PREV, OLDER, OLDEST];
  const readings = (list: Array<number | null>) => list.map((position, i) => ({ weekStart: weeks[i], position }));
  return pair({
    keywordId,
    position: own[0] ?? null,
    previousPosition: own[1] ?? null,
    hasPrevious: own.length > 1,
    previousWeek: own.length > 1 ? PREV : null,
    history: readings(own),
    otherDevice: readings(other),
    ...over,
  });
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
    const out = evaluatePositionDrop([both({ keywordId: "a", previousPosition: 4, position: 9 }), both({ keywordId: "b", previousPosition: 4, position: 8 })], CTX);
    expect(out.map((c) => c.subject)).toEqual(["a"]);
    expect(out[0].kind).toBe("position_drop");
    expect(out[0].severity).toBe("warning");
    expect(out[0].dedupKey).toBe(positionDropKey({ siteId: "s1", keywordId: "a", device: "mobile", weekStart: WEEK }));
    expect(out[0].detail).toMatchObject({ before: 4, after: 9, unit: "place", device: "mobile", keyword: "a" });
    expect(out[0].detail.note).toContain("ordinateur");
  });

  it("ignore un mot-clé qui n'était pas dans le top 10 ou qui est nouveau", () => {
    const out = evaluatePositionDrop(
      [both({ keywordId: "a", previousPosition: 11, position: 40 }), both({ keywordId: "b", previousPosition: null, position: 40 }), both({ keywordId: "c", hasPrevious: false, previousWeek: null, previousPosition: null, position: 50 })],
      CTX,
    );
    expect(out).toEqual([]);
  });

  it("non classé vaut 100 et passe en critique", () => {
    const out = evaluatePositionDrop([both({ keywordId: "a", previousPosition: 10, position: null })], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("critical");
    expect(out[0].detail.after).toBeNull();
  });

  it("critique quand la perte atteint 3 fois le seuil", () => {
    const warn = evaluatePositionDrop([both({ keywordId: "a", previousPosition: 2, position: 16 })], CTX);
    const crit = evaluatePositionDrop([both({ keywordId: "a", previousPosition: 2, position: 17 })], CTX);
    expect(warn[0].severity).toBe("warning");
    expect(crit[0].severity).toBe("critical");
  });

  it("une alerte par appareil et idempotence", () => {
    const pairs = [both({ keywordId: "a", previousPosition: 3, position: 12 }), both({ keywordId: "a", device: "desktop", previousPosition: 3, position: 12 })];
    const a = evaluatePositionDrop(pairs, CTX);
    const b = evaluatePositionDrop([...pairs].reverse(), CTX);
    expect(a).toHaveLength(2);
    expect(new Set(a.map((c) => c.dedupKey)).size).toBe(2);
    expect(b.map((c) => c.dedupKey)).toEqual(a.map((c) => c.dedupKey));
  });

  it("un mot-clé qui gagne ne déclenche rien", () => {
    expect(evaluatePositionDrop([both({ keywordId: "a", previousPosition: 9, position: 2 })], CTX)).toEqual([]);
  });
});

describe("baisse confirmée par un second relevé", () => {
  const drop = lostAtLeast(CTX.positionDropPlaces);

  it("un seul relevé en baisse, l'autre appareil stable : aucune alerte (cas 1 -> 46 sur ordinateur, mobile 3 -> 2)", () => {
    const p = series("a", [46, 1], [2, 3], { device: "desktop", tags: ["prioritaire"] });
    expect(assessDecline(p, drop)).toEqual({ status: "unconfirmed" });
    expect(evaluatePositionDrop([p], CTX)).toEqual([]);
    expect(evaluateLeaveTop10([p], CTX)).toEqual([]);
  });

  it("sans relevé de l'autre appareil cette semaine : la baisse attend", () => {
    expect(evaluatePositionDrop([series("a", [46, 1, 1])], CTX)).toEqual([]);
    // L'autre appareil n'a qu'un relevé de la semaine précédente (sa collecte de la semaine n'est pas arrivée).
    expect(evaluatePositionDrop([series("a", [46, 1, 1], [], { otherDevice: [{ weekStart: PREV, position: 1 }] })], CTX)).toEqual([]);
    // Sans aucune donnée de recoupement (paire minimale), rien non plus.
    expect(evaluatePositionDrop([pair({ keywordId: "a", previousPosition: 1, position: 46 })], CTX)).toEqual([]);
  });

  it("les deux appareils en baisse la même semaine : alerte immédiate", () => {
    const p = series("a", [46, 1], [40, 2], { device: "desktop" });
    expect(assessDecline(p, drop)).toEqual({ status: "confirmed", proof: "both_devices", before: 1, beforeWeek: PREV });
    const out = evaluatePositionDrop([p], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("« a » perd 45 places sur ordinateur (position 1 vers position 46)");
    expect(out[0].detail.note).toBe("Baisse confirmée : le relevé mobile de la même semaine la montre aussi.");
  });

  it("la bonne position d'avant n'a été vue qu'une fois : pas de chute (1 isolé, puis 55 sur les deux appareils)", () => {
    // Ordinateur : 60, puis 1, puis 55 ; mobile : 56 puis 55. Le « 1 » n'a jamais été recoupé.
    const p = series("a", [55, 1, 60], [55, 56], { device: "desktop", tags: ["prioritaire"] });
    expect(assessDecline(p, drop)).toEqual({ status: "unconfirmed" });
    expect(evaluatePositionDrop([p], CTX)).toEqual([]);
    expect(evaluateLeaveTop10([p], CTX)).toEqual([]);
  });

  it("le niveau d'avant est recoupé par le relevé précédent du même appareil", () => {
    // Deux semaines à 1 sur ordinateur, mobile jamais bon : la chute sur les deux appareils est retenue.
    const p = series("a", [55, 1, 1], [55, 56], { device: "desktop" });
    expect(assessDecline(p, drop)).toMatchObject({ status: "confirmed", proof: "both_devices", before: 1 });
  });

  it("deux relevés de suite en baisse sur le même appareil : alerte au second, depuis la position de départ", () => {
    const first = series("a", [46, 1, 2], [2, 3, 3], { device: "desktop" });
    expect(evaluatePositionDrop([first], CTX)).toEqual([]);
    const second = series("a", [44, 46, 1, 2], [2, 2, 3, 3], { device: "desktop" });
    expect(assessDecline(second, drop)).toEqual({ status: "confirmed", proof: "two_readings", before: 1, beforeWeek: OLDER });
    const out = evaluatePositionDrop([second], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("« a » perd 43 places sur ordinateur (position 1 vers position 44)");
    expect(out[0].detail).toMatchObject({ before: 1, after: 44 });
    expect(out[0].detail.note).toContain(OLDER);
    expect(out[0].severity).toBe("critical");
  });

  it("deux relevés de suite : rien si la position est revenue entre-temps", () => {
    expect(evaluatePositionDrop([series("a", [3, 46, 1, 2], [2, 2, 3, 3])], CTX)).toEqual([]);
  });

  it("pas de doublon : une baisse déjà recoupée par l'autre appareil au relevé précédent n'est pas réannoncée", () => {
    const p = series("a", [46, 46, 1, 1], [45, 45, 1, 1]);
    expect(assessDecline(p, drop)).toEqual({ status: "none" });
    expect(evaluatePositionDrop([p], CTX)).toEqual([]);
  });

  it("sortie du top 10 : même exigence, et sans étiquette le second relevé part de la position vieille de deux relevés", () => {
    expect(assessDecline(series("a", [30, 4], [5, 4]), leftTop10)).toEqual({ status: "unconfirmed" });
    const second = series("b", [28, 30, 4, 5], [5, 5, 4, 4]);
    const out = evaluateLeaveTop10([second], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("« b » sort du top 10 sur mobile (position 4 vers position 28)");
  });

  it("un relevé de l'autre appareil d'une autre semaine ne recoupe rien", () => {
    const p = pair({ keywordId: "a", previousPosition: 1, position: 46, otherDevice: [{ weekStart: PREV, position: 40 }, { weekStart: OLDER, position: 1 }] });
    expect(evaluatePositionDrop([p], CTX)).toEqual([]);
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
  const tagged = (over: Partial<RankPair> & { keywordId: string }) => both({ tags: ["prioritaire"], ...over });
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
    const out = evaluateLeaveTop10([tagged({ keywordId: "a", previousPosition: 4, position: 4 }), both({ keywordId: "b", previousPosition: 4, position: 30 })], CTX);
    expect(out).toEqual([]);
  });
  it("sans étiquette, s'applique aux mots-clés du top 10 précédent", () => {
    expect(evaluateLeaveTop10([both({ keywordId: "b", previousPosition: 4, position: 30 })], CTX)).toHaveLength(1);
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
    const twin = [
      { weekStart: WEEK, position: null },
      { weekStart: PREV, position: 6 },
    ];
    const out = evaluateCompetitorAhead([withComp({ "rival.com": 99 }, { "rival.com": null }, { position: null, previousPosition: 6, otherDevice: twin })], CTX);
    expect(out).toHaveLength(1);
  });
  it("recul du site vu sur un seul relevé : le dépassement n'est pas établi", () => {
    // Le concurrent n'a pas bougé (3e) ; seul le site passe de 2 à 46 sur cet appareil, l'autre appareil le voit toujours 2e.
    const stable = [
      { weekStart: WEEK, position: 2 },
      { weekStart: PREV, position: 2 },
    ];
    const alone = withComp({ "rival.com": 3 }, { "rival.com": 3 }, { previousPosition: 2, position: 46, otherDevice: stable });
    expect(evaluateCompetitorAhead([alone], CTX)).toEqual([]);
    const fallen = [
      { weekStart: WEEK, position: 40 },
      { weekStart: PREV, position: 2 },
    ];
    const confirmed = withComp({ "rival.com": 3 }, { "rival.com": 3 }, { previousPosition: 2, position: 46, otherDevice: fallen });
    expect(evaluateCompetitorAhead([confirmed], CTX)).toHaveLength(1);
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
