import { describe, expect, it } from "vitest";
import { declineRuns, heldTwice, isRecovered, isSolidReading, lossOf, unmeasuredBeyond, type RankReading } from "./decline-runs";
import { lostAtLeast } from "./rank-rules";

/** Suites de relevés bas : cas réels du diagnostic et contrat « classé, absent, non mesuré ». */

const WEEKS = ["2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"];
/** Un relevé : rang, null (absent d'une page complète), `{ lu: 18 }` (absent d'une page lue jusqu'au 18e rang), `{ faible: n }`, ou « - » (pas de relevé). */
type R = number | null | { lu: number } | { faible: number | null } | "-";
const serie = (...list: R[]): RankReading[] =>
  list.flatMap((r, i) => {
    const weekStart = WEEKS[i]!;
    if (r === "-") return [];
    if (r === null || typeof r === "number") return [{ weekStart, position: r, depthRead: 100 }];
    return "lu" in r ? [{ weekStart, position: null, depthRead: r.lu }] : [{ weekStart, position: r.faible, weak: true, depthRead: 100 }];
  });
const PERTE_5 = lostAtLeast(5);
const runs = (own: RankReading[], other: RankReading[] = []) => declineRuns(own, other, PERTE_5);
const last = (own: RankReading[], other: RankReading[] = []) => runs(own, other).at(-1);

describe("relevé non mesuré (page de résultats lue en partie)", () => {
  it("35e puis absent sur 18 résultats lus : au mieux 19e, donc aucune baisse", () => {
    expect(runs(serie(8, 8), serie()).length).toBe(0);
    expect(PERTE_5(35, 19)).toBe(false);
    expect(runs(serie(10, 10, { lu: 12 }, { lu: 12 }))).toEqual([]); // 13 contre 10 : rien de prouvé
  });

  it("5e puis absent sur 18 résultats lus : au moins 14 places perdues, vraie information gardée", () => {
    const run = last(serie(5, 5, { lu: 18 }, 14))!;
    expect(run.lows.map((l) => lossOf(run, l))).toEqual([14, 9]);
    expect(run.confirmation).toEqual({ week: WEEKS[3], proof: "two_readings" });
    expect(unmeasuredBeyond(run.lows[0]!)).toBe(18);
  });

  it("un relevé non mesuré ne confirme pas, ne rétablit pas et ne coupe pas la suite", () => {
    // 8 -> 20 -> absent sur 9 lus (10e au mieux : rien de prouvé) -> 21.
    const run = last(serie(8, 8, 20, { lu: 9 }, 21))!;
    expect(run.lows.map((l) => l.weekStart)).toEqual([WEEKS[2], WEEKS[4]]);
    expect(run.confirmation).toEqual({ week: WEEKS[4], proof: "two_readings" }); // un seul relevé sauté, 14 jours
    expect(isRecovered(serie(8, 8, 20, { lu: 9 }, { lu: 9 }), WEEKS[2]!, () => false)).toBe(false); // un seul relevé sûr
  });

  it("deux relevés non mesurés entre les deux relevés bas (21 jours) : pas de confirmation", () => {
    expect(last(serie(8, 8, 20, { lu: 9 }, { lu: 9 }, 21))!.confirmation).toBeNull();
  });

  it("isSolidReading : ni faible, ni page tronquée", () => {
    expect([...serie(4, null, { lu: 18 }, { faible: 40 })].map(isSolidReading)).toEqual([true, true, false, false]);
  });
});

describe("relevés faibles (chute non confirmée par la collecte)", () => {
  it("deux appareils : il faut au moins un relevé sûr", () => {
    expect(last(serie(3, 3, { faible: 40 }), serie(3, 3, { faible: 40 }))!.confirmation).toBeNull();
    expect(last(serie(3, 3, { faible: 40 }), serie(3, 3, 40))!.confirmation?.proof).toBe("both_devices");
  });

  it("deux relevés de suite : il faut un relevé sûr pour confirmer, deux pour une alerte critique", () => {
    const confirmation = (...list: R[]) => last(serie(3, 3, ...list))!.confirmation?.proof ?? null;
    const critique = (...list: R[]) => heldTwice(last(serie(3, 3, ...list))!, () => true);
    expect(confirmation({ faible: 40 }, { faible: 41 })).toBeNull();
    expect(confirmation({ lu: 30 }, { lu: 30 })).toBeNull();
    for (const mixte of [[{ faible: 40 }, 41], [{ lu: 30 }, 41], [40, { lu: 30 }]] as R[][]) {
      expect(confirmation(...mixte)).toBe("two_readings");
      expect(critique(...mixte)).toBe(false);
    }
    expect(critique(40, 41)).toBe(true);
    expect(critique({ lu: 30 }, 40, null)).toBe(true);
  });
});

describe("niveau de départ", () => {
  it("pic d'une semaine puis retour au niveau d'avant : pas une baisse (43, 41, 3, 19, 17)", () => {
    expect(last(serie(43, 41, 3, 19, 17))!.confirmation).toBeNull();
    expect(last(serie(null, null, 5, null, null))!.confirmation).toBeNull();
  });

  it("pic d'une semaine puis position plus basse qu'avant le pic : baisse après deux relevés, jamais critique (58, 36, 6, absent)", () => {
    const run = last(serie(58, 36, 6, { lu: 19 }, null))!;
    expect(run.confirmation).toEqual({ week: WEEKS[4], proof: "two_readings" });
    expect(heldTwice(run, () => true)).toBe(false);
  });

  it("niveau déjà vu un peu plus tôt (4, absent, 1, absent, 57) : le départ est bon", () => {
    const run = last(serie(4, 4, null, 1, null, 57))!;
    expect(run).toMatchObject({ base: { position: 1 }, baseSeen: "yes", confirmation: { week: WEEKS[5] } });
  });

  it("aucun relevé avant le départ : deux relevés sûrs de la baisse, et jamais critique", () => {
    expect(last(serie(4, 40), serie(4, 40))!.confirmation).toBeNull();
    const run = last(serie(4, 40, 41))!;
    expect(run.confirmation?.proof).toBe("two_readings");
    expect(heldTwice(run, () => true)).toBe(false);
  });
});

describe("baisse par étapes", () => {
  it("se juge contre le niveau tenu à son début : 8, 8, 12, 40, 41", () => {
    const run = last(serie(8, 8, 12, 40, 41))!;
    expect(run).toMatchObject({ base: { position: 8, weekStart: WEEKS[1] }, baseSeen: "yes", baseHeld: true, confirmation: { week: WEEKS[4] } });
    expect(run.lows.map((l) => lossOf(run, l))).toEqual([32, 33]);
    expect(heldTwice(run, () => true)).toBe(true);
  });

  it("un relevé isolé ne fait pas un niveau : ni pic d'une semaine, ni simples variations", () => {
    for (const list of [[8, 8, 12, 12], [14, 5, 9, 12, 12], [8, 5, 9, 12, 12], [43, 3, 41, 44, 45]] as R[][]) expect(last(serie(...list))?.confirmation ?? null).toBeNull();
  });

  it("après une baisse terminée, une nouvelle doit partir aussi du niveau retrouvé", () => {
    expect(runs(serie(3, 3, 25, 25, 7, 7)).length).toBe(1);
    const suite = (...list: number[]) => runs([...serie(3, 3, 25, 25, 7, 7), ...list.map((position, i) => ({ weekStart: ["2026-11-30", "2026-12-07"][i]!, position, depthRead: 100 }))]);
    expect(suite(9, 9)).toHaveLength(1); // 9 contre 7 : rien de nouveau, même si 3 était tenu il y a un mois
    expect(suite(13, 13)).toMatchObject([{ ended: true }, { base: { position: 7 }, confirmation: { proof: "two_readings" } }]);
  });
});

describe("disparition", () => {
  it("deux absences sûres de suite, comparées au meilleur niveau tenu, même hors du top 10 au moment de disparaître", () => {
    const run = last(serie(1, 1, 56, 54, null, null))!;
    expect(run).toMatchObject({ base: { position: 1 }, baseSeen: "yes", latest: { proof: "two_readings" } });
    expect(last(serie(20, 20, null, null))).toMatchObject({ base: { position: 20 }, baseSeen: "unknown", confirmation: { week: WEEKS[3] } });
  });

  it("une seule absence, des pages lues en partie ou un niveau jamais tenu ne suffisent pas", () => {
    for (const list of [[15, 15, null], [15, 15, { lu: 30 }, { lu: 30 }], [15, 70, null, null], [21, 21, null, null]] as R[][]) expect(last(serie(...list))?.confirmation ?? null).toBeNull();
  });
});

describe("fin de suite et rechute", () => {
  it("baisse confirmée : un seul bon relevé ne la termine pas, deux de suite oui", () => {
    expect(runs(serie(3, 3, 25, 25, 4, 25)).map((r) => r.ended)).toEqual([false]);
    expect(runs(serie(3, 3, 25, 25, 4, 4)).map((r) => r.ended)).toEqual([true]);
  });

  it("3, 3, 20, 3, 25, 26 : la première baisse est terminée, la rechute est une autre suite, confirmée une fois", () => {
    const [first, second] = runs(serie(3, 3, 20, 3, 25, 26));
    expect(first).toMatchObject({ ended: true, confirmation: null });
    expect(second).toMatchObject({ ended: false, confirmation: { week: WEEKS[5], proof: "two_readings" } });
    expect(second!.lows[0]!.weekStart).toBe(WEEKS[4]);
  });

  it("une baisse qui dure reste une seule suite, confirmée à la même semaine", () => {
    for (const list of [[3, 3, 20, 21], [3, 3, 20, 21, 30], [3, 3, 20, 21, 30, null]] as R[][]) {
      expect(runs(serie(...list)).map((r) => r.confirmation?.week)).toEqual([WEEKS[3]]);
    }
  });
});
