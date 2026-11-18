import { describe, expect, it } from "vitest";
import {
  STALE_AFTER_DAYS,
  ageInDays,
  ageLabel,
  boundsSentence,
  carriedForwardLabel,
  endSentence,
  formatCheckedDate,
  freshnessBounds,
  freshnessOf,
  isStaleAge,
} from "./rank-metrics-freshness";

const NOW = "2026-11-18T10:00:00.000Z";

describe("âge d'un relevé", () => {
  it("jours entiers vers le bas, jamais négatif", () => {
    expect(ageInDays("2026-11-15T12:00:00.000Z", NOW)).toBe(2);
    expect(ageInDays("2026-11-18T09:00:00.000Z", NOW)).toBe(0);
    expect(ageInDays("2026-11-19T09:00:00.000Z", NOW)).toBe(0);
  });
  it("date absente ou invalide : null", () => {
    expect(ageInDays(null, NOW)).toBeNull();
    expect(ageInDays("pas une date", NOW)).toBeNull();
  });
  it("« il y a 3 j » ; « aujourd'hui » ; « date inconnue »", () => {
    expect(ageLabel(3)).toBe("il y a 3 j");
    expect(ageLabel(0)).toBe("aujourd'hui");
    expect(ageLabel(null)).toBe("date inconnue");
  });
});

describe("relevé ancien : plus de 8 jours", () => {
  it("8 jours n'est pas ancien, 9 jours l'est ; âge inconnu non marqué", () => {
    expect(STALE_AFTER_DAYS).toBe(8);
    expect(isStaleAge(8)).toBe(false);
    expect(isStaleAge(9)).toBe(true);
    expect(isStaleAge(null)).toBe(false);
  });
  it("freshnessOf marque ancien à 9 jours", () => {
    const old = freshnessOf("2026-11-09T08:00:00.000Z", NOW);
    expect(old).toMatchObject({ ageDays: 9, stale: true, dateLabel: "9 nov.", ageLabel: "il y a 9 j" });
    expect(freshnessOf("2026-11-16T08:00:00.000Z", NOW).stale).toBe(false);
  });
});

describe("date réelle (pas seulement le lundi de la semaine)", () => {
  it("jour UTC en français, année seulement si elle diffère", () => {
    expect(formatCheckedDate("2026-11-16T09:00:00.000Z", NOW)).toBe("16 nov.");
    expect(formatCheckedDate("2025-12-30T09:00:00.000Z", NOW)).toBe("30 déc. 2025");
    expect(formatCheckedDate(null, NOW)).toBe("—");
  });
  it("jamais de double point final", () => {
    expect(endSentence("Dernier relevé le 16 nov.")).toBe("Dernier relevé le 16 nov.");
    expect(endSentence("Dernier relevé")).toBe("Dernier relevé.");
  });
});

describe("relevé reporté d'une semaine précédente", () => {
  it("le dit explicitement avec la date et l'âge", () => {
    expect(carriedForwardLabel("2026-11-02T08:00:00.000Z", NOW)).toBe("dernier relevé connu du 2 nov. (il y a 16 j) — ancien");
    expect(carriedForwardLabel("2026-11-12T08:00:00.000Z", NOW)).toBe("dernier relevé connu du 12 nov. (il y a 6 j)");
  });
  it("sans date : formule générale", () => {
    expect(carriedForwardLabel(null, NOW)).toBe("dernier relevé connu d'une semaine précédente");
  });
});

describe("bornes d'âge", () => {
  it("plus récent, plus ancien, nombre d'anciens ; dates inconnues ignorées", () => {
    const b = freshnessBounds(["2026-11-16T09:00:00.000Z", "2026-11-02T09:00:00.000Z", null, "2026-11-10T09:00:00.000Z"], NOW);
    expect(b).toEqual({
      newestCheckedAt: "2026-11-16T09:00:00.000Z",
      oldestCheckedAt: "2026-11-02T09:00:00.000Z",
      newestAgeDays: 2,
      oldestAgeDays: 16,
      total: 4,
      stale: 1,
    });
  });
  it("aucune date : bornes nulles", () => {
    expect(freshnessBounds([null], NOW)).toMatchObject({ newestCheckedAt: null, oldestCheckedAt: null, total: 1, stale: 0 });
  });
  it("phrase : une date si tous les relevés sont du même jour, sinon les deux bornes", () => {
    const same = freshnessBounds(["2026-11-16T09:00:00.000Z", "2026-11-16T10:00:00.000Z"], NOW);
    expect(boundsSentence(same, NOW)).toBe("Dernier relevé le 16 nov. (il y a 2 j).");
    const two = freshnessBounds(["2026-11-16T09:00:00.000Z", "2026-11-09T09:00:00.000Z"], NOW);
    expect(boundsSentence(two, NOW)).toBe("Dernier relevé le 16 nov. (il y a 2 j) ; le plus ancien date du 9 nov. (il y a 9 j).");
    expect(boundsSentence(freshnessBounds([], NOW), NOW)).toBe("");
  });
});
