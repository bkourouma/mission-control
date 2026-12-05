import { describe, expect, it } from "vitest";
import { shiftDays } from "@/lib/seo/period";
import { groupWeeklyClicks, lastUsableDay, mondayOf, type DayClicks } from "./weekly";

// 2026-01-05 est un lundi.
const MON = "2026-01-05";
const days = (from: string, count: number, clicks = 1, skip: number[] = []): DayClicks[] =>
  Array.from({ length: count }, (_, i) => i)
    .filter((i) => !skip.includes(i))
    .map((i) => ({ date: shiftDays(from, i), clicks }));

describe("mondayOf / lastUsableDay", () => {
  it("trouve le lundi de la semaine", () => {
    expect(mondayOf("2026-01-05")).toBe("2026-01-05");
    expect(mondayOf("2026-01-11")).toBe("2026-01-05");
    expect(mondayOf("2026-01-12")).toBe("2026-01-12");
  });
  it("retire 2 jours de données et jamais après hier", () => {
    expect(lastUsableDay("2026-03-10", "2026-03-12")).toBe("2026-03-08");
    expect(lastUsableDay("2026-03-12", "2026-03-12")).toBe("2026-03-10");
    expect(lastUsableDay("2026-03-30", "2026-03-12")).toBe("2026-03-11");
  });
});

describe("groupWeeklyClicks", () => {
  it("somme des semaines complètes lundi-dimanche", () => {
    const w = groupWeeklyClicks(days(MON, 21, 2), "2026-02-20");
    expect(w.map((x) => x.weekStart)).toEqual(["2026-01-05", "2026-01-12"]); // le 3e dimanche est dans les 2 derniers jours
    expect(w.every((x) => x.clicks === 14 && !x.interpolated)).toBe(true);
  });

  it("exclut la semaine en cours même si ses jours existent", () => {
    // Données jusqu'au dimanche 2026-01-18, aujourd'hui = lundi 19 : lastUsable = 16 -> seule la 1re semaine.
    const w = groupWeeklyClicks(days(MON, 14), "2026-01-19");
    expect(w.map((x) => x.weekStart)).toEqual(["2026-01-05"]);
  });

  it("ignore le début incomplet et la fin incomplète", () => {
    const w = groupWeeklyClicks(days("2026-01-07", 40), "2026-03-01"); // commence un mercredi
    expect(w[0].weekStart).toBe("2026-01-12");
    expect(w[w.length - 1].weekStart <= "2026-02-09").toBe(true);
    expect(w.every((x) => !x.interpolated)).toBe(true);
  });

  it("interpole une semaine trouée à l'intérieur de la série", () => {
    const all = [...days(MON, 7, 10), ...days("2026-01-12", 7, 10).slice(0, 4), ...days("2026-01-19", 7, 30), ...days("2026-01-26", 9, 30)];
    const w = groupWeeklyClicks(all, "2026-03-01");
    expect(w.map((x) => [x.weekStart, x.clicks, x.interpolated])).toEqual([
      ["2026-01-05", 70, false],
      ["2026-01-12", 140, true],
      ["2026-01-19", 210, false],
      ["2026-01-26", 210, false],
    ]);
  });

  it("jours pas encore livrés par Google (retard de 1 à 3 jours) : aucune semaine à zéro, la dernière finit avant la dernière donnée", () => {
    // Données complètes jusqu'au dimanche 2026-02-08 ; aujourd'hui = jeudi 2026-02-12 (2026-02-09 à 11 pas encore livrés).
    const w = groupWeeklyClicks(days(MON, 35, 3), "2026-02-12");
    expect(w.map((x) => x.weekStart)).toEqual(["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"]);
    expect(w.every((x) => x.clicks === 21 && !x.interpolated)).toBe(true);
  });

  it("données arrêtées depuis 10 jours : la série s'arrête à la dernière semaine complète et fiable, sans semaine à zéro", () => {
    // Données jusqu'au mercredi 2026-02-04, aujourd'hui = samedi 2026-02-14.
    const w = groupWeeklyClicks(days(MON, 31, 3), "2026-02-14");
    expect(w.map((x) => x.weekStart)).toEqual(["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"]);
    expect(w.every((x) => x.clicks === 21)).toBe(true);
  });

  it("série vide ou trop récente : aucune semaine", () => {
    expect(groupWeeklyClicks([], "2026-03-01")).toEqual([]);
    expect(groupWeeklyClicks(days(MON, 5), "2026-01-10")).toEqual([]);
  });
});
