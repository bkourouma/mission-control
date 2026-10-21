import { describe, expect, it } from "vitest";
import {
  buildPeriodParams,
  clampRange,
  computeDelta,
  daysBetween,
  eachDay,
  formatDayFr,
  formatRangeFr,
  GSC_LAG_DAYS,
  isIsoDate,
  parsePeriodParams,
  resolvePeriod,
  resolvePeriodFromSearch,
  shiftDays,
  shiftMonths,
  todayIso,
  withPeriodParams,
} from "@/lib/seo/period";

describe("dates UTC", () => {
  it("valide les jours réels du calendrier", () => {
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("12/10/2026")).toBe(false);
    expect(isIsoDate(undefined)).toBe(false);
  });
  it("décale en jours, y compris au passage d'année et en année bissextile", () => {
    expect(shiftDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(shiftDays("2026-02-28", 1)).toBe("2026-03-01");
  });
  it("décale en mois en ramenant le jour à la fin du mois", () => {
    expect(shiftMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(shiftMonths("2024-03-31", -1)).toBe("2024-02-29");
    expect(shiftMonths("2026-10-31", -3)).toBe("2026-07-31");
    expect(shiftMonths("2026-01-15", -2)).toBe("2025-11-15");
    expect(shiftMonths("2026-12-31", 2)).toBe("2027-02-28");
  });
  it("compte les jours, bornes incluses par défaut", () => {
    expect(daysBetween("2026-10-01", "2026-10-07")).toBe(7);
    expect(daysBetween("2026-10-01", "2026-10-07", false)).toBe(6);
    expect(daysBetween("2026-10-07", "2026-10-01", false)).toBe(-6);
  });
  it("énumère les jours", () => {
    expect(eachDay({ from: "2026-12-30", to: "2027-01-02" })).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(eachDay({ from: "2026-10-05", to: "2026-10-04" })).toEqual([]);
  });
  it("borne un intervalle", () => {
    const bounds = { from: "2026-10-05", to: "2026-10-20" };
    expect(clampRange({ from: "2026-10-01", to: "2026-10-10" }, bounds)).toEqual({ from: "2026-10-05", to: "2026-10-10" });
    expect(clampRange({ from: "2026-10-21", to: "2026-10-25" }, bounds)).toBeNull();
  });
  it("donne le jour courant selon le fuseau demandé", () => {
    const now = new Date("2026-10-20T03:00:00Z");
    expect(todayIso(now)).toBe("2026-10-20");
    expect(todayIso(now, "America/Los_Angeles")).toBe("2026-10-19");
    expect(todayIso(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
  });
});

describe("paramètres d'URL", () => {
  it("lit les valeurs, retombe sur le défaut si inconnues", () => {
    expect(parsePeriodParams(new URLSearchParams(""))).toEqual({ key: "28d", compare: true });
    expect(parsePeriodParams(new URLSearchParams("periode=3m&comparer=0"))).toEqual({ key: "3m", compare: false });
    expect(parsePeriodParams(new URLSearchParams("periode=zzz&comparer=peut-etre"))).toEqual({ key: "28d", compare: true });
    expect(parsePeriodParams({ periode: ["all", "7d"], comparer: "false" })).toEqual({ key: "all", compare: false });
    expect(parsePeriodParams({ comparer: "true" }, { compare: false })).toEqual({ key: "28d", compare: true });
    expect(parsePeriodParams({}, { key: "7d", compare: false })).toEqual({ key: "7d", compare: false });
  });
  it("omet les valeurs par défaut et conserve les autres paramètres", () => {
    expect(buildPeriodParams({ key: "28d", compare: true }).toString()).toBe("");
    expect(buildPeriodParams({ key: "7d", compare: false }).toString()).toBe("periode=7d&comparer=0");
    const base = new URLSearchParams("q=seo&periode=3m&page=2");
    const next = withPeriodParams(base, { key: "28d", compare: true });
    expect(next.toString()).toBe("q=seo&page=2");
    expect(base.toString()).toBe("q=seo&periode=3m&page=2"); // l'entrée n'est pas modifiée
  });
  it("garde toutes les valeurs si demandé, selon les défauts fournis", () => {
    expect(buildPeriodParams({ key: "28d", compare: true }, {}, { keepDefaults: true }).toString()).toBe("periode=28d&comparer=1");
    expect(buildPeriodParams({ key: "7d", compare: false }, { key: "7d", compare: false }).toString()).toBe("");
  });
});

describe("resolvePeriod", () => {
  const today = "2026-10-20";
  it("7 jours et 28 jours se terminent à la fin de période", () => {
    const p7 = resolvePeriod({ key: "7d", compare: true, today });
    expect(p7.current).toEqual({ from: "2026-10-14", to: "2026-10-20" });
    expect(p7.days).toBe(7);
    expect(p7.previous).toEqual({ from: "2026-10-07", to: "2026-10-13" });
    const p28 = resolvePeriod({ key: "28d", compare: true, today });
    expect(p28.current).toEqual({ from: "2026-09-23", to: "2026-10-20" });
    expect(p28.previous).toEqual({ from: "2026-08-26", to: "2026-09-22" });
    expect(p28.days).toBe(28);
  });
  it("applique le retard Search Console", () => {
    const p = resolvePeriod({ key: "7d", compare: false, today, lagDays: GSC_LAG_DAYS });
    expect(p.current).toEqual({ from: "2026-10-12", to: "2026-10-18" });
    expect(p.previous).toBeNull();
    expect(p.compare).toBe(false);
  });
  it("3 mois et 12 mois sont des mois calendaires", () => {
    const p3 = resolvePeriod({ key: "3m", compare: true, today });
    expect(p3.current).toEqual({ from: "2026-07-21", to: "2026-10-20" });
    expect(p3.days).toBe(92);
    expect(p3.previous).toEqual({ from: "2026-04-20", to: "2026-07-20" });
    const p12 = resolvePeriod({ key: "12m", compare: false, today });
    expect(p12.current).toEqual({ from: "2025-10-21", to: "2026-10-20" });
    expect(p12.days).toBe(365);
  });
  it("gère les fins de mois (31 -> 30 jours) et les années bissextiles", () => {
    expect(resolvePeriod({ key: "3m", compare: false, today: "2026-05-31" }).current).toEqual({ from: "2026-03-01", to: "2026-05-31" });
    expect(resolvePeriod({ key: "3m", compare: false, today: "2026-11-30" }).current).toEqual({ from: "2026-08-31", to: "2026-11-30" });
    expect(resolvePeriod({ key: "12m", compare: false, today: "2024-02-29" }).current).toEqual({ from: "2023-03-01", to: "2024-02-29" });
    expect(resolvePeriod({ key: "12m", compare: false, today: "2025-02-28" }).days).toBe(366);
    expect(resolvePeriod({ key: "12m", compare: false, today: "2024-12-31" }).days).toBe(366);
  });
  it("passe l'année", () => {
    const p = resolvePeriod({ key: "7d", compare: true, today: "2027-01-03" });
    expect(p.current).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(p.previous).toEqual({ from: "2026-12-21", to: "2026-12-27" });
  });
  it("« Tout » part de la première date, sans période précédente", () => {
    const p = resolvePeriod({ key: "all", compare: true, today, earliest: "2025-06-10" });
    expect(p.current).toEqual({ from: "2025-06-10", to: "2026-10-20" });
    expect(p.previous).toBeNull();
    expect(p.days).toBe(498);
  });
  it("« Tout » sans date connue remonte de 16 mois", () => {
    expect(resolvePeriod({ key: "all", compare: false, today }).current.from).toBe("2025-06-20");
  });
  it("« Tout » avec une première date postérieure à la fin se réduit à un jour", () => {
    const p = resolvePeriod({ key: "all", compare: true, today, earliest: "2026-11-01" });
    expect(p.current).toEqual({ from: "2026-10-20", to: "2026-10-20" });
    expect(p.days).toBe(1);
  });
  it("période précédente contiguë et de même durée pour chaque clé", () => {
    for (const key of ["7d", "28d", "3m", "12m"] as const) {
      const p = resolvePeriod({ key, compare: true, today: "2026-03-31" });
      expect(p.previous).not.toBeNull();
      expect(shiftDays(p.previous!.to, 1)).toBe(p.current.from);
      expect(daysBetween(p.previous!.from, p.previous!.to)).toBe(p.days);
    }
  });
  it("résout depuis les paramètres d'URL", () => {
    const p = resolvePeriodFromSearch({ periode: "7d" }, { today, lagDays: 2 });
    expect(p.key).toBe("7d");
    expect(p.compare).toBe(true);
    expect(p.current.to).toBe("2026-10-18");
    expect(resolvePeriodFromSearch({}, { today, defaults: { key: "3m", compare: false } }).key).toBe("3m");
  });
});

describe("affichage français", () => {
  it("formate les jours", () => {
    expect(formatDayFr("2026-10-12")).toBe("12 oct. 2026");
    expect(formatDayFr("2026-10-12", "short")).toBe("12 oct.");
    expect(formatDayFr("2026-02-01")).toBe("1 févr. 2026");
    expect(formatDayFr("2026-08-05", "short")).toBe("5 août");
  });
  it("formate les intervalles", () => {
    expect(formatRangeFr({ from: "2026-10-01", to: "2026-10-28" })).toBe("1 – 28 oct. 2026");
    expect(formatRangeFr({ from: "2026-09-28", to: "2026-10-12" })).toBe("28 sept. – 12 oct. 2026");
    expect(formatRangeFr({ from: "2025-12-28", to: "2026-01-03" })).toBe("28 déc. 2025 – 3 janv. 2026");
    expect(formatRangeFr({ from: "2026-10-12", to: "2026-10-12" })).toBe("12 oct. 2026");
  });
});

describe("computeDelta", () => {
  it("calcule la variation relative", () => {
    expect(computeDelta(120, 100)).toEqual({ current: 120, previous: 100, change: 0.2 });
    expect(computeDelta(50, 100).change).toBe(-0.5);
  });
  it("renvoie null sans base de comparaison", () => {
    expect(computeDelta(10, null)).toEqual({ current: 10, previous: null, change: null });
    expect(computeDelta(10, undefined).change).toBeNull();
    expect(computeDelta(10, 0)).toEqual({ current: 10, previous: 0, change: null });
  });
});
