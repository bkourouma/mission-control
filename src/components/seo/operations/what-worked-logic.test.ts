import { describe, expect, it } from "vitest";
import type { HorizonResult } from "@/lib/seo/operations/effets-bilan";
import { beforeAfter, CAUTION_TEXT, demoBilan, EMPTY_TEXT, horizonCells, summarySentence } from "./what-worked-logic";

const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
const h = (over: Partial<HorizonResult>): HorizonResult => ({
  horizonDays: 28, status: "MEASURED", assessmentState: "BENEFIT", dueAt: null, measuredAt: "2026-11-21T00:00:00.000Z",
  clicksBefore: 100, clicksAfter: 140, impressionsBefore: 1000, impressionsAfter: 1300, positionBefore: 9, positionAfter: 6.5,
  clickChange: 0.4, controlClickChange: 0.05, ...over,
});

describe("cellules des horizons", () => {
  it("avant → après pour clics, impressions et position, variations signées", () => {
    const c = horizonCells(h({}));
    expect(norm(c.clicks)).toBe("100 → 140");
    expect(norm(c.impressions)).toBe("1 000 → 1 300");
    expect(norm(c.position)).toBe("9,0 → 6,5");
    expect(norm(c.clickChange)).toBe("+40 %");
    expect(norm(c.control)).toBe("+5 %");
    expect(c.horizon).toBe("J+28");
    expect(c.status).toContain("Mesurée le");
  });
  it("mesure attendue : date prévue, tirets", () => {
    const c = horizonCells(h({ status: "WAITING", assessmentState: null, measuredAt: null, dueAt: "2026-12-30T00:00:00.000Z", clicksBefore: null }));
    expect(c.status).toContain("Attendue le");
    expect(c.clicks).toBe("—");
    expect(c.clickChange).toBe("—");
  });
  it("données insuffisantes et valeur manquante", () => {
    expect(horizonCells(h({ status: "INSUFFICIENT", clickChange: null })).status).toBe("Données insuffisantes");
    expect(beforeAfter(null, 3, String)).toBe("—");
  });
});

describe("démonstration et textes", () => {
  it("jeu cohérent : un positif, un neutre, un négatif, un trop tôt", () => {
    const b = demoBilan();
    expect(b.actions.map((a) => a.verdict)).toEqual(["POSITIVE", "NEUTRAL", "NEGATIVE", "TOO_EARLY"]);
    expect(norm(summarySentence(b))).toBe("4 actions appliquées : 1 à effet positif probable, 1 neutre, 1 à effet négatif probable, 1 trop tôt pour le dire.");
  });
  it("textes imposés", () => {
    expect(CAUTION_TEXT).toBe("Ces comparaisons avant / après ne prouvent pas à elles seules qu'une action est la cause du changement.");
    expect(EMPTY_TEXT).toBe("Aucune mesure d'effet pour le moment. Les effets sont mesurés 7, 28 et 56 jours après l'application d'une action.");
  });
});
