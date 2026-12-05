import { describe, expect, it } from "vitest";
import { computeNextRunAt, messageQuoteAboveMax, parseScheduleInput } from "./schedule-logic";

const at = (s: string) => new Date(s);
const iso = (d: Date | null) => d?.toISOString() ?? null;

describe("computeNextRunAt", () => {
  it("aucune fréquence : null", () => {
    expect(computeNextRunAt("none", 1, at("2026-12-05T10:00:00Z"))).toBeNull();
  });

  it("hebdomadaire : le même jour avant 06:00 UTC passe le jour même", () => {
    // 2026-12-07 est un lundi.
    expect(iso(computeNextRunAt("weekly", 1, at("2026-12-07T05:59:59Z")))).toBe("2026-12-07T06:00:00.000Z");
  });

  it("hebdomadaire : le même jour à 06:00 pile ou après passe à la semaine suivante (strictement après)", () => {
    expect(iso(computeNextRunAt("weekly", 1, at("2026-12-07T06:00:00Z")))).toBe("2026-12-14T06:00:00.000Z");
    expect(iso(computeNextRunAt("weekly", 1, at("2026-12-07T18:00:00Z")))).toBe("2026-12-14T06:00:00.000Z");
  });

  it("hebdomadaire : dimanche = 7", () => {
    // 2026-12-05 est un samedi : le prochain dimanche est le 6.
    expect(iso(computeNextRunAt("weekly", 7, at("2026-12-05T10:00:00Z")))).toBe("2026-12-06T06:00:00.000Z");
    expect(iso(computeNextRunAt("weekly", 7, at("2026-12-06T06:00:00Z")))).toBe("2026-12-13T06:00:00.000Z");
  });

  it("hebdomadaire : passage d'année", () => {
    // 2026-12-31 est un jeudi ; prochain lundi : 2027-01-04.
    expect(iso(computeNextRunAt("weekly", 1, at("2026-12-31T12:00:00Z")))).toBe("2027-01-04T06:00:00.000Z");
  });

  it("mensuelle : le jour du mois n'est pas encore passé", () => {
    expect(iso(computeNextRunAt("monthly", 15, at("2026-12-05T10:00:00Z")))).toBe("2026-12-15T06:00:00.000Z");
  });

  it("mensuelle : même jour avant / après l'heure", () => {
    expect(iso(computeNextRunAt("monthly", 5, at("2026-12-05T05:00:00Z")))).toBe("2026-12-05T06:00:00.000Z");
    expect(iso(computeNextRunAt("monthly", 5, at("2026-12-05T06:00:00Z")))).toBe("2027-01-05T06:00:00.000Z");
  });

  it("mensuelle : fin de mois et changement d'année", () => {
    expect(iso(computeNextRunAt("monthly", 28, at("2026-12-31T23:00:00Z")))).toBe("2027-01-28T06:00:00.000Z");
    expect(iso(computeNextRunAt("monthly", 1, at("2027-01-31T23:59:59Z")))).toBe("2027-02-01T06:00:00.000Z");
    expect(iso(computeNextRunAt("monthly", 28, at("2027-02-28T07:00:00Z")))).toBe("2027-03-28T06:00:00.000Z");
  });

  it("le résultat est toujours strictement après `after`", () => {
    for (let h = 0; h < 24 * 40; h += 7) {
      const after = new Date(Date.UTC(2026, 11, 1, 0) + h * 3_600_000);
      for (const day of [1, 4, 7]) expect(computeNextRunAt("weekly", day, after)!.getTime()).toBeGreaterThan(after.getTime());
      for (const day of [1, 15, 28]) expect(computeNextRunAt("monthly", day, after)!.getTime()).toBeGreaterThan(after.getTime());
    }
  });
});

describe("parseScheduleInput", () => {
  const ok = (v: unknown) => {
    const r = parseScheduleInput(v);
    if (!r.ok) throw new Error(r.message);
    return r.value;
  };
  const ko = (v: unknown) => {
    const r = parseScheduleInput(v);
    if (r.ok) throw new Error("devait être refusé");
    return r.message;
  };

  it("accepte « aucune » sans coût", () => {
    expect(ok({ frequency: "none" })).toEqual({ frequency: "none", day: 1, maxCostUsd: null });
  });
  it("accepte hebdomadaire et mensuelle avec coût, arrondi au cent", () => {
    expect(ok({ frequency: "weekly", day: 7, maxCostUsd: 1.234 })).toEqual({ frequency: "weekly", day: 7, maxCostUsd: 1.23 });
    expect(ok({ frequency: "monthly", day: 28, maxCostUsd: 50 }).maxCostUsd).toBe(50);
  });
  it("refuse une fréquence active sans coût maximal", () => {
    expect(ko({ frequency: "weekly", day: 1, maxCostUsd: null })).toMatch(/coût maximal/);
    expect(ko({ frequency: "monthly", day: 1 })).toMatch(/coût maximal/);
  });
  it("refuse un coût hors bornes", () => {
    expect(ko({ frequency: "weekly", day: 1, maxCostUsd: 0 })).toMatch(/0,01/);
    expect(ko({ frequency: "weekly", day: 1, maxCostUsd: -2 })).toMatch(/0,01/);
    expect(ko({ frequency: "weekly", day: 1, maxCostUsd: 50.01 })).toMatch(/dépasser/);
    expect(ko({ frequency: "weekly", day: 1, maxCostUsd: "2" })).toMatch(/nombre/);
  });
  it("refuse un jour hors bornes selon la fréquence", () => {
    expect(ko({ frequency: "weekly", day: 8, maxCostUsd: 1 })).toMatch(/1 \(lundi\) et 7/);
    expect(ko({ frequency: "weekly", day: 0, maxCostUsd: 1 })).toMatch(/semaine/);
    expect(ko({ frequency: "monthly", day: 29, maxCostUsd: 1 })).toMatch(/1 et 28/);
    expect(ko({ frequency: "monthly", day: 1.5, maxCostUsd: 1 })).toMatch(/entier/);
  });
  it("refuse une fréquence inconnue et les champs en trop", () => {
    expect(ko({ frequency: "daily", day: 1, maxCostUsd: 1 })).toMatch(/fréquence/);
    expect(ko({ frequency: "none", extra: 1 })).toBeTruthy();
    expect(ko(null)).toBeTruthy();
  });
});

describe("messageQuoteAboveMax", () => {
  it("formate les deux montants", () => {
    expect(messageQuoteAboveMax(3.456, 2)).toBe("Le devis de ce relevé (3,46 $) dépasse le coût maximal fixé (2,00 $) : relevé non lancé.");
  });
});
