import { describe, expect, it } from "vitest";
import { auditDateLabel, countsDelta, nextSelection, periodLabel, pickerAudits, pickerOptionLabel, optimizationScoreDelta, scoreDelta, scoreText } from "./compare-logic";
import { FIXTURE_AUDIT_CHOICES, FIXTURE_COMPARE } from "./fixtures-overview";

describe("scoreDelta", () => {
  it("écart arrondi à une décimale, null si inconnu", () => {
    expect(scoreDelta({ score: 70.1 }, { score: 79.9 })).toBe(9.8);
    expect(scoreDelta({ score: 80 }, { score: 70 })).toBe(-10);
    expect(scoreDelta({ score: null }, { score: 70 })).toBeNull();
    expect(scoreDelta({ score: 70 }, { score: null })).toBeNull();
  });
  it("écarts de compteurs", () => {
    const d = countsDelta(FIXTURE_COMPARE.from, FIXTURE_COMPARE.to);
    expect(d.ERROR).toBe(FIXTURE_COMPARE.to.errors - FIXTURE_COMPARE.from.errors);
  });
});

describe("periodLabel", () => {
  it("« du 3 oct. au 10 oct. »", () => {
    expect(periodLabel("2026-10-03T08:00:00.000Z", "2026-10-10T08:00:00.000Z")).toBe("du 3 oct. au 10 oct.");
  });
  it("ajoute l'année quand elle diffère", () => {
    expect(periodLabel("2025-12-28T08:00:00.000Z", "2026-01-04T08:00:00.000Z")).toBe("du 28 déc. 2025 au 4 janv. 2026");
  });
  it("même jour et date invalide", () => {
    expect(periodLabel("2026-10-03T01:00:00.000Z", "2026-10-03T20:00:00.000Z")).toBe("le 3 oct.");
    expect(periodLabel("x", "2026-10-03T01:00:00.000Z")).toBe("—");
    expect(auditDateLabel("x")).toBe("—");
  });
});

describe("scoreText", () => {
  it("une décimale comme la jauge, « — » si inconnu (jamais 0)", () => {
    expect(scoreText(79.2)).toBe("79,2");
    expect(scoreText(79)).toBe("79,0");
    expect(scoreText(0)).toBe("0,0");
    expect(scoreText(null)).toBe("—");
    expect(scoreText(Number.NaN)).toBe("—");
  });
  it("libellé du sélecteur avec la décimale", () => {
    const a = { ...FIXTURE_AUDIT_CHOICES[0], score: 79.2, errors: 1 };
    expect(pickerOptionLabel(a)).toContain("score 79,2 · 1 erreur");
    expect(pickerOptionLabel({ ...a, score: null })).toContain("score indisponible");
  });
});

describe("sélecteur", () => {
  it("garde les 10 derniers audits terminés, du plus récent au plus ancien", () => {
    const extra = { ...FIXTURE_AUDIT_CHOICES[0], id: "echec", status: "FAILED" as const };
    const liste = pickerAudits([extra, ...FIXTURE_AUDIT_CHOICES, { ...FIXTURE_AUDIT_CHOICES[0], id: "vieux", date: "2020-01-01T00:00:00.000Z" }]);
    expect(liste).toHaveLength(10);
    expect(liste.some((a) => a.id === "echec")).toBe(false);
    expect(liste.some((a) => a.id === "vieux")).toBe(false);
    expect(new Date(liste[0].date).getTime()).toBeGreaterThan(new Date(liste[9].date).getTime());
  });
  it("ne permet jamais deux fois le même audit", () => {
    expect(nextSelection("from", "b", "a", "b")).toEqual({ fromId: "b", toId: "a" });
    expect(nextSelection("to", "a", "a", "b")).toEqual({ fromId: "b", toId: "a" });
    expect(nextSelection("from", "c", "a", "b")).toEqual({ fromId: "c", toId: "b" });
    expect(nextSelection("to", "c", "a", "b")).toEqual({ fromId: "a", toId: "c" });
  });
});

describe("optimizationScoreDelta", () => {
  it("écart arrondi à une décimale", () => {
    expect(optimizationScoreDelta({ optimizationScore: 50.2 }, { optimizationScore: 61.3 })).toBe(11.1);
    expect(optimizationScoreDelta({ optimizationScore: 70 }, { optimizationScore: 60 })).toBe(-10);
  });
  it("null (ou absent) d'un côté : pas d'écart", () => {
    expect(optimizationScoreDelta({ optimizationScore: null }, { optimizationScore: 60 })).toBeNull();
    expect(optimizationScoreDelta({ optimizationScore: 60 }, { optimizationScore: null })).toBeNull();
    expect(optimizationScoreDelta({}, { optimizationScore: 60 })).toBeNull();
    expect(optimizationScoreDelta({ optimizationScore: Number.NaN }, { optimizationScore: 60 })).toBeNull();
  });
});
