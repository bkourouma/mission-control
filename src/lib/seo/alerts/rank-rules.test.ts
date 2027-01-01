import { describe, expect, it } from "vitest";
import {
  BATCH_DROP_MIN_KEYWORDS,
  BATCH_DROP_MIN_RATIO,
  BATCH_DROP_RATIO_FLOOR,
  HYSTERESIS_RECOVERY_READINGS,
  IMPLAUSIBLE_DROP_PLACES,
  MAX_WEEK_GAP_DAYS,
  SINGLE_READING_TEXT,
  assessDecline,
  conditionHolds,
  currentObservationFor,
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
  holdOf,
  type RankPair,
  type RankRuleContext,
} from "./rank-rules";
import type { OpenAlertRef } from "./eval-types";
import { competitorAheadKey, customAlertKey, digestKey, leaveTop10Key, positionDropBatchKey, positionDropKey, type SeoAlertRuleDto } from "./types";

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

/** Paire dont la position de départ est établie (S-2 + S-1) et la variation recoupée sur les deux appareils. */
function both(over: Partial<RankPair> & { keywordId: string }): RankPair {
  const p = pair(over);
  return {
    ...p,
    history: p.hasPrevious
      ? [
          { weekStart: p.weekStart, position: p.position },
          { weekStart: PREV, position: p.previousPosition },
          { weekStart: OLDER, position: p.previousPosition },
        ]
      : [{ weekStart: p.weekStart, position: p.position }],
    otherDevice: [
      { weekStart: p.weekStart, position: p.position },
      { weekStart: PREV, position: p.previousPosition },
      { weekStart: OLDER, position: p.previousPosition },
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
  it("alerte à la perte exacte du seuil, pas en dessous, avec beforeWeek et weekStart", () => {
    const out = evaluatePositionDrop([both({ keywordId: "a", previousPosition: 4, position: 9 }), both({ keywordId: "b", previousPosition: 4, position: 8 })], CTX);
    expect(out.map((c) => c.subject)).toEqual(["a"]);
    expect(out[0].kind).toBe("position_drop");
    expect(out[0].severity).toBe("warning");
    expect(out[0].dedupKey).toBe(positionDropKey({ siteId: "s1", keywordId: "a", device: "mobile", weekStart: WEEK }));
    expect(out[0].detail).toMatchObject({ before: 4, after: 9, beforeWeek: PREV, weekStart: WEEK, unit: "place", device: "mobile", keyword: "a" });
    expect(out[0].detail.note).toContain("ordinateur");
  });

  it("ignore un mot-clé qui n'était pas dans le top 10 ou qui est nouveau", () => {
    const out = evaluatePositionDrop(
      [both({ keywordId: "a", previousPosition: 11, position: 40 }), both({ keywordId: "b", previousPosition: null, position: 40 }), both({ keywordId: "c", hasPrevious: false, previousWeek: null, previousPosition: null, position: 50 })],
      CTX,
    );
    expect(out).toEqual([]);
  });

  it("non classé (null) ou chute > 50 places : plafonné à warning sur 1 seul relevé (both_devices), critique seulement sur 2 relevés (two_readings)", () => {
    expect(IMPLAUSIBLE_DROP_PLACES).toBe(50);

    // 1 seul relevé (both_devices) avec position === null : jamais critical -> warning + mention explicite.
    const singleNull = evaluatePositionDrop([both({ keywordId: "a", previousPosition: 10, position: null })], CTX);
    expect(singleNull).toHaveLength(1);
    expect(singleNull[0].severity).toBe("warning");
    expect(singleNull[0].detail.after).toBeNull();
    expect(singleNull[0].detail.note).toBe(SINGLE_READING_TEXT);
    expect(singleNull[0].detail.note).not.toContain("confirmée");

    // Borne exacte : 50 places (5 -> 55) n'est pas « brutale », 51 places (5 -> 56) l'est. Une seule semaine n'est jamais critique.
    const drop50 = evaluatePositionDrop([both({ keywordId: "b", previousPosition: 5, position: 55 })], CTX);
    const drop51 = evaluatePositionDrop([both({ keywordId: "c", previousPosition: 5, position: 56 })], CTX);
    expect(drop50[0].severity).toBe("warning");
    expect(drop50[0].detail.note).not.toContain(SINGLE_READING_TEXT);
    expect(drop51[0].severity).toBe("warning");
    expect(drop51[0].detail.note).toBe(SINGLE_READING_TEXT);

    // 2 relevés consécutifs sur le même appareil (two_readings) : null et > 50 places passent bien en critical.
    const twoNull = evaluatePositionDrop([series("d", [null, null, 6, 6], [6, 6, 6, 6])], CTX);
    expect(twoNull).toHaveLength(1);
    expect(twoNull[0].severity).toBe("critical");
    expect(twoNull[0].detail).toMatchObject({ before: 6, after: null, beforeWeek: OLDER, weekStart: WEEK });
    expect(twoNull[0].detail.note).not.toContain(SINGLE_READING_TEXT);

    const twoOver50 = evaluatePositionDrop([series("e", [60, 62, 5, 5], [5, 5, 5, 5])], CTX);
    expect(twoOver50).toHaveLength(1);
    expect(twoOver50[0].severity).toBe("critical");
    expect(twoOver50[0].detail).toMatchObject({ before: 5, after: 60, beforeWeek: OLDER, weekStart: WEEK });
  });

  it("critique quand la plus petite des deux pertes de suite atteint 3 fois le seuil ; jamais sur une seule semaine", () => {
    const severity = (own: Array<number | null>) => evaluatePositionDrop([series("a", own, [2, 2, 2, 2])], CTX).map((c) => c.severity);
    expect(severity([17, 17, 2, 2])).toEqual(["critical"]);
    expect(severity([17, 16, 2, 2])).toEqual(["warning"]);
    expect(severity([16, 17, 2, 2])).toEqual(["warning"]);
    // Même ampleur sur les deux appareils, mais une seule semaine.
    expect(evaluatePositionDrop([both({ keywordId: "a", previousPosition: 2, position: 40 })], CTX).map((c) => c.severity)).toEqual(["warning"]);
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

  it("salve >= 5 mots-clés (chute > 50 / null) : 1 alerte position_drop_batch (warning) au lieu de N individuelles ; critical seulement si majorité confirmée sur 2 relevés OK", () => {
    expect(BATCH_DROP_MIN_KEYWORDS).toBe(5);
    expect(BATCH_DROP_MIN_RATIO).toBe(0.3);
    expect(BATCH_DROP_RATIO_FLOOR).toBe(3);

    // 5 mots-clés sur 20 Top 10 (25 % < 30 %, mais >= 5 mots-clés) chutent brutalement sur 1 relevé (both_devices) + 1 chute modérée (3 -> 9).
    const brutal = Array.from({ length: 5 }, (_, i) =>
      both({ keywordId: `b${i + 1}`, query: `mot brutal ${i + 1}`, previousPosition: i + 1, position: i % 2 === 0 ? null : 70 }),
    );
    const modest = both({ keywordId: "m1", query: "mot modere", previousPosition: 3, position: 9 });
    const stable = Array.from({ length: 14 }, (_, i) => both({ keywordId: `s${i + 1}`, previousPosition: 4, position: 4 }));

    const out = evaluatePositionDrop([...brutal, modest, ...stable], CTX);
    const batches = out.filter((c) => c.kind === "position_drop_batch");
    const singles = out.filter((c) => c.kind === "position_drop");
    expect(batches).toHaveLength(1);
    expect(singles.map((s) => s.subject)).toEqual(["mot modere"]);
    expect(batches[0].dedupKey).toBe(positionDropBatchKey({ siteId: "s1", device: "mobile", weekStart: WEEK }));
    expect(batches[0].severity).toBe("warning");
    expect(batches[0].unconfirmed).toBe(true);
    expect(batches[0].detail.device).toBe("mobile");
    expect(batches[0].detail.weekStart).toBe(WEEK);
    expect(batches[0].detail.note).toBe(
      "Chute groupée de 5 mots-clés sur le même relevé — anomalie probable de collecte, d'indexation ou de pénalité globale.",
    );
    expect(batches[0].detail.items).toHaveLength(5);
    expect(batches[0].detail.items?.[0]).toMatchObject({ keywordId: "b1", query: "mot brutal 1", before: 1, after: null });

    // Confirmée sur 2 relevés OK consécutifs (two_readings) pour la majorité (3/5) -> critical, non unconfirmed.
    const twoOk = Array.from({ length: 5 }, (_, i) =>
      series(`t${i + 1}`, [null, null, 3, 3], [3, 3, 3, 3], { query: `mot two ${i + 1}` }),
    );
    const confirmedOut = evaluatePositionDrop(twoOk, CTX);
    expect(confirmedOut).toHaveLength(1);
    expect(confirmedOut[0].kind).toBe("position_drop_batch");
    expect(confirmedOut[0].severity).toBe("critical");
    expect(confirmedOut[0].unconfirmed).toBeUndefined();

    // Un seul des deux relevés bas est sûr : la salve reste warning. Aucun n'est sûr (SUSPECT) : rien ne part.
    const suspect = (n: number) => twoOk.map((p) => ({ ...p, status: "SUSPECT" as const, history: p.history?.map((h, i) => (i < n ? { ...h, status: "SUSPECT" as const } : h)) }));
    expect(evaluatePositionDrop(suspect(2), CTX)).toEqual([]);
    const suspectOut = evaluatePositionDrop(suspect(1), CTX);
    expect(suspectOut).toHaveLength(1);
    expect(suspectOut[0].severity).toBe("warning");
    expect(suspectOut[0].unconfirmed).toBe(true);
  });

  it("salve >= 30 % avec plancher 3 : 3/10 regroupe, 2/2 (plancher) et 3/11 (< 30 %) restent individuels", () => {
    // 3/10 = 30 % et >= 3 -> 1 alerte groupée.
    const threeOfTen = [
      ...Array.from({ length: 3 }, (_, i) => both({ keywordId: `d${i}`, previousPosition: 2, position: null })),
      ...Array.from({ length: 7 }, (_, i) => both({ keywordId: `ok${i}`, previousPosition: 4, position: 4 })),
    ];
    const batch3 = evaluatePositionDrop(threeOfTen, CTX);
    expect(batch3).toHaveLength(1);
    expect(batch3[0].kind).toBe("position_drop_batch");

    // 2/2 = 100 % mais < plancher 3 -> 2 alertes individuelles (pas de faux batch sur petit site).
    const twoOfTwo = [both({ keywordId: "a", previousPosition: 2, position: null }), both({ keywordId: "b", previousPosition: 3, position: 80 })];
    const small = evaluatePositionDrop(twoOfTwo, CTX);
    expect(small).toHaveLength(2);
    expect(small.every((c) => c.kind === "position_drop")).toBe(true);

    // 3/11 = 27,3 % < 30 % et < 5 -> 3 alertes individuelles.
    const threeOfEleven = [...threeOfTen, both({ keywordId: "ok7", previousPosition: 5, position: 5 })];
    const underRatio = evaluatePositionDrop(threeOfEleven, CTX);
    expect(underRatio).toHaveLength(3);
    expect(underRatio.every((c) => c.kind === "position_drop")).toBe(true);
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

  it("les deux appareils en baisse la même semaine (depuis une base établie en S-2) : alerte immédiate", () => {
    const p = series("a", [46, 1, 1], [40, 2, 2], { device: "desktop" });
    expect(assessDecline(p, drop)).toMatchObject({ status: "confirmed", proof: "both_devices", before: 1, beforeWeek: PREV, confirmedWeek: WEEK });
    const out = evaluatePositionDrop([p], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("« a » perd 45 places sur ordinateur (position 1 vers position 46)");
    expect(out[0].detail).toMatchObject({ before: 1, after: 46, beforeWeek: PREV, weekStart: WEEK });
    expect(out[0].detail.note).toBe("Baisse confirmée : le relevé mobile de la même semaine la montre aussi.");
  });

  it("scénario réel Immotopia « logiciel syndic » (61 -> 5 -> null mobile + 57 -> 4 -> 11 desktop) : pic isolé d'1 semaine jamais validé", () => {
    const mobile = series("syndic", [null, 5, 61], [11, 4, 57], { device: "mobile", query: "logiciel syndic", tags: ["prioritaire"] });
    const desktop = series("syndic", [11, 4, 57], [null, 5, 61], { device: "desktop", query: "logiciel syndic", tags: ["prioritaire"] });
    expect(assessDecline(mobile, drop)).toEqual({ status: "unconfirmed" });
    expect(assessDecline(desktop, drop)).toEqual({ status: "unconfirmed" });
    expect(assessDecline(mobile, leftTop10)).toEqual({ status: "unconfirmed" });
    expect(assessDecline(desktop, leftTop10)).toEqual({ status: "unconfirmed" });
    expect(evaluatePositionDrop([mobile, desktop], CTX)).toEqual([]);
    expect(evaluateLeaveTop10([mobile, desktop], CTX)).toEqual([]);

    // Même la semaine suivante, le pic isolé (S-2 = 5 après S-3 = 61) ne doit pas déclencher via two_readings.
    const mobileNext = series("syndic", [null, null, 5, 61], [12, 11, 4, 57], { device: "mobile", tags: ["prioritaire"] });
    expect(evaluatePositionDrop([mobileNext], CTX)).toEqual([]);
    expect(evaluateLeaveTop10([mobileNext], CTX)).toEqual([]);
  });

  it("la bonne position d'avant n'a été vue qu'une fois : pas de chute (1 isolé, puis 55 sur les deux appareils)", () => {
    // Ordinateur : 60, puis 1, puis 55 ; mobile : 56 puis 55. Le « 1 » n'a jamais été recoupé.
    const p = series("a", [55, 1, 60], [55, 56], { device: "desktop", tags: ["prioritaire"] });
    expect(assessDecline(p, drop)).toEqual({ status: "unconfirmed" });
    expect(evaluatePositionDrop([p], CTX)).toEqual([]);
    expect(evaluateLeaveTop10([p], CTX)).toEqual([]);
  });

  it("both_devices exige une baisse réelle de l'autre appareil (twinPrev -> twinCurr) depuis une base comparable", () => {
    // Ordinateur : 1 -> 1 -> 55 ; mobile : 56 -> 55 (le mobile n'a PAS baissé, il a même gagné 1 place).
    const noOtherDrop = series("a", [55, 1, 1], [55, 56], { device: "desktop" });
    expect(assessDecline(noOtherDrop, drop)).toEqual({ status: "unconfirmed" });
    expect(evaluatePositionDrop([noOtherDrop], CTX)).toEqual([]);

    // Ordinateur : 1 -> 1 -> 55 ; mobile : 55 -> 65 (baisse de 10 places mais mobile était déjà 55e, base non comparable).
    const nonComparable = series("a", [55, 1, 1], [65, 55], { device: "desktop" });
    expect(assessDecline(nonComparable, drop)).toEqual({ status: "unconfirmed" });

    // Ordinateur : 1 -> 1 -> 55 ; mobile sans relevé précédent (seulement S0=55) : impossible de constater une baisse mobile.
    const noTwinPrev = series("a", [55, 1, 1], [55], { device: "desktop" });
    expect(assessDecline(noTwinPrev, drop)).toEqual({ status: "unconfirmed" });

    // Ordinateur : 1 -> 1 -> 45 ; mobile : 3 -> 40 (base comparable dans le top 10 + baisse réelle du mobile) : confirmé.
    const realBoth = series("a", [45, 1, 1], [40, 3], { device: "desktop" });
    expect(assessDecline(realBoth, drop)).toMatchObject({ status: "confirmed", proof: "both_devices", before: 1, beforeWeek: PREV, confirmedWeek: WEEK });
  });

  it("deux relevés de suite en baisse sur le même appareil : alerte au second, depuis la position de départ (S-2)", () => {
    const first = series("a", [46, 1, 2], [2, 3, 3], { device: "desktop" });
    expect(evaluatePositionDrop([first], CTX)).toEqual([]);
    const second = series("a", [44, 46, 1, 2], [2, 2, 3, 3], { device: "desktop" });
    expect(assessDecline(second, drop)).toMatchObject({ status: "confirmed", proof: "two_readings", before: 1, beforeWeek: OLDER, confirmedWeek: WEEK });
    const out = evaluatePositionDrop([second], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("« a » perd 43 places sur ordinateur (position 1 vers position 44)");
    expect(out[0].detail).toMatchObject({ before: 1, after: 44, beforeWeek: OLDER, weekStart: WEEK });
    // Les semaines comparées sont dans le détail : la note ne les répète pas.
    expect(out[0].detail.note).toBe("Baisse confirmée par deux relevés de suite sur ordinateur.");
    expect(out[0].severity).toBe("critical");
  });

  it("two_readings se déclenche bien quand both_devices avait refusé au relevé précédent faute de baisse sur l'autre appareil", () => {
    // S-1 avait desktop 1->55 mais mobile 56->55 (non confirmé) ; à S0 desktop reste à 55 -> confirmé par two_readings.
    const p = series("a", [55, 55, 1, 1], [55, 55, 56, 56], { device: "desktop" });
    expect(assessDecline(p, drop)).toMatchObject({ status: "confirmed", proof: "two_readings", before: 1, beforeWeek: OLDER, confirmedWeek: WEEK });
  });

  it("deux relevés de suite : rien si la position est revenue entre-temps", () => {
    expect(evaluatePositionDrop([series("a", [3, 46, 1, 2], [2, 2, 3, 3])], CTX)).toEqual([]);
  });

  it("pas de doublon : une baisse déjà confirmée au relevé précédent garde la même clé (et la même alerte)", () => {
    const before = series("a", [46, 1, 1], [45, 1, 1], { weekStart: PREV, history: [PREV, OLDER, OLDEST].map((weekStart, i) => ({ weekStart, position: [46, 1, 1][i] })), otherDevice: [PREV, OLDER, OLDEST].map((weekStart, i) => ({ weekStart, position: [45, 1, 1][i] })) });
    const after = series("a", [46, 46, 1, 1], [45, 45, 1, 1]);
    expect(assessDecline(after, drop)).toMatchObject({ status: "confirmed", confirmedWeek: PREV });
    const [first] = evaluatePositionDrop([before], CTX);
    const [second] = evaluatePositionDrop([after], CTX);
    expect(second!.dedupKey).toBe(first!.dedupKey);
    expect([first!.severity, second!.severity]).toEqual(["warning", "critical"]);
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

  it("départ vieux de plus de 14 jours : un seul relevé ne confirme rien, même sur les deux appareils ; le second relevé sûr, si", () => {
    expect(MAX_WEEK_GAP_DAYS).toBe(14);
    // 21 jours entre 2026-09-28 et 2026-10-19 (deux semaines sans collecte).
    const staleGap = pair({
      keywordId: "gap",
      weekStart: "2026-10-19",
      previousWeek: "2026-09-28",
      hasPrevious: true,
      previousPosition: 3,
      position: 40,
      history: [
        { weekStart: "2026-10-19", position: 40 },
        { weekStart: "2026-09-28", position: 3 },
        { weekStart: "2026-09-21", position: 3 },
      ],
      otherDevice: [
        { weekStart: "2026-10-19", position: 40 },
        { weekStart: "2026-09-28", position: 3 },
      ],
    });
    expect(assessDecline(staleGap, drop)).toEqual({ status: "unconfirmed" });
    expect(evaluatePositionDrop([staleGap], CTX)).toEqual([]);
    const next = { ...staleGap, weekStart: "2026-10-26", position: 41, history: [{ weekStart: "2026-10-26", position: 41 }, ...staleGap.history!] };
    expect(evaluatePositionDrop([next], CTX)).toMatchObject([{ severity: "warning", detail: { before: 3, after: 41 } }]);
    // Plus de 28 jours : la comparaison n'a plus de sens.
    const tooOld = { ...next, history: [...next.history.slice(0, 2), { weekStart: "2026-09-14", position: 3 }, { weekStart: "2026-09-07", position: 3 }] };
    expect(assessDecline(tooOld, drop)).toEqual({ status: "none" });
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
  it("alerte quand un prioritaire quitte le top 10, avec beforeWeek et weekStart", () => {
    const out = evaluateLeaveTop10([tagged({ keywordId: "a", previousPosition: 10, position: 11 })], CTX);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("warning");
    expect(out[0].detail).toMatchObject({ before: 10, after: 11, beforeWeek: PREV, weekStart: WEEK });
    expect(out[0].dedupKey).toBe(leaveTop10Key({ siteId: "s1", keywordId: "a", device: "mobile", weekStart: WEEK }));
  });
  it("non classé (null) : warning sur 1 seul relevé (both_devices), critique seulement sur 2 relevés (two_readings)", () => {
    const single = evaluateLeaveTop10([tagged({ keywordId: "a", previousPosition: 4, position: null })], CTX);
    expect(single).toHaveLength(1);
    expect(single[0].severity).toBe("warning");
    expect(single[0].detail.note).toBe(SINGLE_READING_TEXT);

    const two = evaluateLeaveTop10([series("a", [null, null, 4, 4], [4, 4, 4, 4], { tags: ["prioritaire"] })], CTX);
    expect(two).toHaveLength(1);
    expect(two[0].severity).toBe("critical");
    expect(two[0].detail).toMatchObject({ before: 4, after: null, beforeWeek: OLDER, weekStart: WEEK });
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

  it("site absent de la page lue : le titre dit ce qui est su, sans « contre non mesuré »", () => {
    const titre = (over: Partial<RankPair>) => evaluateCompetitorAhead([withComp({ "rival.com": 4 }, { "rival.com": 20 }, over)], CTX)[0]?.title;
    expect(titre({ position: null, depthRead: 18, previousPosition: 18 })).toMatch(/: position 4, votre site n'est pas dans les 18 premiers$/);
    expect(titre({ position: null, depthRead: 100, previousPosition: 18 })).toMatch(/: position 4, votre site est hors du top 100$/);
    expect(titre({ position: 9, previousPosition: 8 })).toMatch(/: position 4 contre position 9$/);
  });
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
    const history = [
      { weekStart: WEEK, position: null },
      { weekStart: PREV, position: 6 },
      { weekStart: OLDER, position: 6 },
    ];
    const twin = [
      { weekStart: WEEK, position: null },
      { weekStart: PREV, position: 6 },
      { weekStart: OLDER, position: 6 },
    ];
    const out = evaluateCompetitorAhead([withComp({ "rival.com": 99 }, { "rival.com": null }, { position: null, previousPosition: 6, history, otherDevice: twin })], CTX);
    expect(out).toHaveLength(1);
  });
  it("recul du site vu sur un seul relevé : le dépassement n'est pas établi", () => {
    // Le concurrent n'a pas bougé (3e) ; seul le site passe de 2 à 46 sur cet appareil, l'autre appareil le voit toujours 2e.
    const ownHistory = [
      { weekStart: WEEK, position: 46 },
      { weekStart: PREV, position: 2 },
      { weekStart: OLDER, position: 2 },
    ];
    const stable = [
      { weekStart: WEEK, position: 2 },
      { weekStart: PREV, position: 2 },
    ];
    const alone = withComp({ "rival.com": 3 }, { "rival.com": 3 }, { previousPosition: 2, position: 46, history: ownHistory, otherDevice: stable });
    expect(evaluateCompetitorAhead([alone], CTX)).toEqual([]);
    const fallen = [
      { weekStart: WEEK, position: 40 },
      { weekStart: PREV, position: 2 },
    ];
    const confirmed = withComp({ "rival.com": 3 }, { "rival.com": 3 }, { previousPosition: 2, position: 46, history: ownHistory, otherDevice: fallen });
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
    expect(digestStats(pairs)).toEqual({ total: 7, top3: 3, top10: 1, top100: 2, notRanked: 1, unmeasured: 0, gains: 3, losses: 2 });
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

describe("holdOf", () => {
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

  it("position_drop (hystérésis 2 relevés OK) : maintenue sur 1 relevé rétabli, résolue après 2 relevés OK consécutifs rétablis", () => {
    expect(HYSTERESIS_RECOVERY_READINGS).toBe(2);
    const key = positionDropKey({ siteId: "s1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const o = open("position_drop", key, { before: 4, after: 9, weekStart: OLD });
    // Toujours en baisse -> reste ouverte.
    expect(holdOf(o, [pair({ keywordId: "k1", position: 9 })], ctx).holds).toBe(true);
    expect(holdOf(o, [pair({ keywordId: "k1", position: null })], ctx).holds).toBe(true);
    // 1 seul relevé OK rétabli (10-19 = 8, alors que 10-12 = 9) -> hystérésis : reste ouverte.
    const oneRecovered = pair({
      keywordId: "k1",
      weekStart: "2026-10-19",
      position: 8,
      history: [
        { weekStart: "2026-10-19", position: 8, status: "OK" },
        { weekStart: "2026-10-12", position: 9, status: "OK" },
      ],
    });
    expect(holdOf(o, [oneRecovered], ctx).holds).toBe(true);
    // 2 relevés consécutifs rétablis mais l'un est SUSPECT -> ne résout pas.
    const oneSuspect = pair({
      keywordId: "k1",
      weekStart: "2026-10-26",
      position: 6,
      history: [
        { weekStart: "2026-10-26", position: 6, status: "OK" },
        { weekStart: "2026-10-19", position: 8, status: "SUSPECT" },
        { weekStart: "2026-10-12", position: 9, status: "OK" },
      ],
    });
    expect(holdOf(o, [oneSuspect], ctx).holds).toBe(true);
    // 2 relevés OK consécutifs rétablis depuis la semaine de l'alerte -> auto-résolue !
    const twoOkRecovered = pair({
      keywordId: "k1",
      weekStart: "2026-10-26",
      position: 6,
      history: [
        { weekStart: "2026-10-26", position: 6, status: "OK" },
        { weekStart: "2026-10-19", position: 8, status: "OK" },
        { weekStart: "2026-10-12", position: 9, status: "OK" },
      ],
    });
    expect(holdOf(o, [twoOkRecovered], ctx).holds).toBe(false);
    // Autre appareil, mot-clé absent ou détail sans before -> résolue.
    expect(holdOf(o, [pair({ keywordId: "k1", device: "desktop", position: 20 })], ctx).holds).toBe(false);
    expect(holdOf(o, [], ctx).holds).toBe(false);
    expect(holdOf(open("position_drop", key, {}), [pair({ keywordId: "k1", position: 50 })], ctx).holds).toBe(false);
    // Pas de relevé cette semaine pour un mot-clé encore suivi : donnée manquante, l'alerte est gardée.
    expect(holdOf(o, [], { ...ctx, pending: new Set([pendingKey("k1", "mobile")]) }).holds).toBe(true);
    expect(holdOf(o, [], { ...ctx, pending: new Set([pendingKey("k1", "desktop"), pendingKey("k2", "mobile")]) }).holds).toBe(false);
    // Relevés présents (2 OK rétablis) : résolue, même si le couple figure par erreur dans « pending ».
    expect(holdOf(o, [twoOkRecovered], { ...ctx, pending: new Set([pendingKey("k1", "mobile")]) }).holds).toBe(false);
  });

  it("hystérésis scénario 21/12 → 23/12 → 28/12 : réécriture en place de la semaine d'alerte ne résout pas prématurément", () => {
    const key = positionDropKey({ siteId: "s1", keywordId: "k1", device: "mobile", weekStart: "2026-12-21" });
    const o = open("position_drop", key, { before: 3, after: 60, beforeWeek: "2026-12-14", weekStart: "2026-12-21" });
    // 23/12 : la semaine du 21/12 est réécrite en place à 4 (OK). Le relevé du 14/12 (= 3) est ANTÉRIEUR à l'alerte : ne compte pas !
    const dec23 = pair({
      keywordId: "k1",
      weekStart: "2026-12-21",
      position: 4,
      history: [
        { weekStart: "2026-12-21", position: 4, status: "OK" },
        { weekStart: "2026-12-14", position: 3, status: "OK" },
      ],
    });
    expect(holdOf(o, [dec23], ctx).holds).toBe(true);
    expect(currentObservationFor(o, [dec23])).toBe(4);
    // 28/12 rechute à 60 -> reste ouverte sans aucune oscillation.
    const dec28Drop = pair({
      keywordId: "k1",
      weekStart: "2026-12-28",
      position: 60,
      history: [
        { weekStart: "2026-12-28", position: 60, status: "OK" },
        { weekStart: "2026-12-21", position: 4, status: "OK" },
      ],
    });
    expect(holdOf(o, [dec28Drop], ctx).holds).toBe(true);
    // 28/12 confirmé rétabli à 5 (2e relevé OK >= 2026-12-21) -> auto-résolue proprement.
    const dec28Ok = pair({
      keywordId: "k1",
      weekStart: "2026-12-28",
      position: 5,
      history: [
        { weekStart: "2026-12-28", position: 5, status: "OK" },
        { weekStart: "2026-12-21", position: 4, status: "OK" },
      ],
    });
    expect(holdOf(o, [dec28Ok], ctx).holds).toBe(false);
  });

  it("leave_top10 (hystérésis 2 relevés OK) : maintenue hors top 10 ou après 1 seul retour, résolue après 2 relevés OK consécutifs dans le top 10", () => {
    const o = open("leave_top10", leaveTop10Key({ siteId: "s1", keywordId: "k1", device: "mobile", weekStart: OLD }), { weekStart: OLD });
    expect(holdOf(o, [pair({ keywordId: "k1", position: 11 })], ctx).holds).toBe(true);
    expect(holdOf(o, [pair({ keywordId: "k1", position: null })], ctx).holds).toBe(true);
    // 1 seul relevé dans le top 10 -> maintenue.
    expect(
      holdOf(
        o,
        [pair({ keywordId: "k1", weekStart: "2026-10-19", position: 10, history: [{ weekStart: "2026-10-19", position: 10, status: "OK" }, { weekStart: "2026-10-12", position: 15, status: "OK" }] })],
        ctx,
      ).holds,
    ).toBe(true);
    // 2 relevés OK consécutifs dans le top 10 -> résolue.
    expect(
      holdOf(
        o,
        [pair({ keywordId: "k1", weekStart: "2026-10-26", position: 8, history: [{ weekStart: "2026-10-26", position: 8, status: "OK" }, { weekStart: "2026-10-19", position: 10, status: "OK" }] })],
        ctx,
      ).holds,
    ).toBe(false);
  });

  it("position_drop_batch : gardée tant que >= 3 mots-clés restent touchés, résolue quand la salve se résorbe sur 2 relevés OK", () => {
    const key = positionDropBatchKey({ siteId: "s1", device: "mobile", weekStart: OLD });
    const o = open("position_drop_batch", key, {
      device: "mobile",
      weekStart: OLD,
      items: [
        { label: "k1", keywordId: "k1", query: "k1", before: 3, after: null },
        { label: "k2", keywordId: "k2", query: "k2", before: 4, after: null },
        { label: "k3", keywordId: "k3", query: "k3", before: 5, after: null },
      ],
    });
    // 1 seul relevé rétabli -> hystérésis : la salve reste ouverte.
    const oneRec = ["k1", "k2", "k3"].map((id) =>
      pair({ keywordId: id, weekStart: "2026-10-19", position: 4, history: [{ weekStart: "2026-10-19", position: 4, status: "OK" }, { weekStart: "2026-10-12", position: null, status: "OK" }] }),
    );
    expect(holdOf(o, oneRec, ctx).holds).toBe(true);
    // 2 relevés OK consécutifs rétablis -> salve résorbée -> résolue.
    const twoRec = ["k1", "k2", "k3"].map((id) =>
      pair({ keywordId: id, weekStart: "2026-10-26", position: 4, history: [{ weekStart: "2026-10-26", position: 4, status: "OK" }, { weekStart: "2026-10-19", position: 4, status: "OK" }] }),
    );
    expect(holdOf(o, twoRec, ctx).holds).toBe(false);
  });

  it("competitor_ahead : vraie tant que le concurrent reste devant", () => {
    const o = open("competitor_ahead", competitorAheadKey({ siteId: "s1", keywordId: "k1", device: "mobile", domain: "rival.com", weekStart: OLD }));
    const p = (comp: number | null, position: number | null) => pair({ keywordId: "k1", position, competitors: { current: { "rival.com": comp }, previous: null } });
    expect(holdOf(o, [p(3, 5)], ctx).holds).toBe(true);
    expect(holdOf(o, [p(5, 5)], ctx).holds).toBe(false);
    expect(holdOf(o, [p(null, 5)], ctx).holds).toBe(false);
    expect(holdOf(o, [p(50, null)], ctx).holds).toBe(true);
    expect(holdOf(o, [pair({ keywordId: "k1", position: 5 })], ctx).holds).toBe(false);
    // Résultats du relevé courant absents : gardée tant que le mot-clé reste prioritaire.
    const prio = { priorityTag: "prioritaire", hasTaggedKeywords: true };
    expect(holdOf(o, [pair({ keywordId: "k1", position: 5, tags: ["prioritaire"] })], { ...ctx, priority: prio }).holds).toBe(true);
    expect(holdOf(o, [pair({ keywordId: "k1", position: 5, tags: ["autre"] })], { ...ctx, priority: prio }).holds).toBe(false);
    expect(holdOf(o, [pair({ keywordId: "k1", position: 5, tags: ["prioritaire"] })], ctx).holds).toBe(false);
    expect(holdOf(o, [pair({ keywordId: "k1", position: 5, competitors: { current: { "autre.com": 1 }, previous: null } })], ctx).holds).toBe(false);
  });

  it("custom : sans relevé cette semaine, gardée seulement si la règle existe et est active", () => {
    const key = customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const o = open("custom", key, { before: 2 }, "r1");
    const pending = new Set([pendingKey("k1", "mobile")]);
    expect(holdOf(o, [], { ...ctx, pending, rules: [rule({ id: "r1" })] }).holds).toBe(true);
    expect(holdOf(o, [], { ...ctx, pending, rules: [rule({ id: "r1", enabled: false })] }).holds).toBe(false);
    expect(holdOf(o, [], { ...ctx, pending, rules: [] }).holds).toBe(false);
    expect(holdOf(o, [], { ...ctx, rules: [rule({ id: "r1" })] }).holds).toBe(false);
  });

  it("custom : drop, gain, enter_top, leave_top", () => {
    const key = customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const at = (position: number | null) => [pair({ keywordId: "k1", position })];
    const drop = open("custom", key, { before: 2 }, "r1");
    expect(holdOf(drop, at(5), { ...ctx, rules: [rule({ id: "r1", condition: "drop", threshold: 3 })] }).holds).toBe(true);
    expect(holdOf(drop, at(4), { ...ctx, rules: [rule({ id: "r1", condition: "drop", threshold: 3 })] }).holds).toBe(false);
    const gain = open("custom", key, { before: 20 }, "r1");
    expect(holdOf(gain, at(10), { ...ctx, rules: [rule({ id: "r1", condition: "gain", threshold: 10 })] }).holds).toBe(true);
    expect(holdOf(gain, at(11), { ...ctx, rules: [rule({ id: "r1", condition: "gain", threshold: 10 })] }).holds).toBe(false);
    const enter = open("custom", key, { before: 14, after: 9 }, "r1");
    expect(holdOf(enter, at(10), { ...ctx, rules: [rule({ id: "r1", condition: "enter_top", threshold: 10 })] }).holds).toBe(true);
    expect(holdOf(enter, at(11), { ...ctx, rules: [rule({ id: "r1", condition: "enter_top", threshold: 10 })] }).holds).toBe(false);
    const leave = open("custom", key, { before: 9, after: 14 }, "r1");
    expect(holdOf(leave, at(null), { ...ctx, rules: [rule({ id: "r1", condition: "leave_top", threshold: 10 })] }).holds).toBe(true);
    expect(holdOf(leave, at(10), { ...ctx, rules: [rule({ id: "r1", condition: "leave_top", threshold: 10 })] }).holds).toBe(false);
  });

  it("custom : règle disparue, inactive ou ne visant plus ce mot-clé : non gardée", () => {
    const key = customAlertKey({ siteId: "s1", ruleId: "r1", keywordId: "k1", device: "mobile", weekStart: OLD });
    const o = open("custom", key, { before: 2 }, "r1");
    const p = [pair({ keywordId: "k1", position: 50 })];
    expect(holdOf(o, p, ctx).holds).toBe(false);
    expect(holdOf(o, p, { ...ctx, rules: [rule({ id: "r1", enabled: false })] }).holds).toBe(false);
    expect(holdOf(o, p, { ...ctx, rules: [rule({ id: "r1", keywordId: "autre" })] }).holds).toBe(false);
    expect(holdOf(o, p, { ...ctx, rules: [rule({ id: "r1" })] }).holds).toBe(true);
  });

  it("les récapitulatifs ne sont jamais gardés", () => {
    expect(holdOf(open("digest", digestKey({ siteId: "s1", weekStart: OLD })), [pair({ keywordId: "k1" })], ctx).holds).toBe(false);
  });
});

describe("normalizeDomain", () => {
  it("retire protocole, www, chemin et point final", () => {
    expect(normalizeDomain(" HTTPS://www.Rival.com/page?x=1 ")).toBe("rival.com");
    expect(normalizeDomain("rival.com.")).toBe("rival.com");
  });
});
