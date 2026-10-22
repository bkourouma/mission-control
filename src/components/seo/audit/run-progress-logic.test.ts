import { describe, expect, it } from "vitest";
import { elapsedLabel, estimatedTotal, formatDuration, progressPercent, progressText } from "./run-progress-logic";

describe("progressPercent", () => {
  it("rapporte aux pages découvertes, sinon au plafond", () => {
    expect(progressPercent(120, 800, 2000)).toBe(15);
    expect(progressPercent(100, 0, 400)).toBe(25);
  });
  it("borné de 0 à 100, jamais NaN", () => {
    expect(progressPercent(0, 0, 0)).toBe(0);
    expect(progressPercent(900, 800, 2000)).toBe(100);
    expect(progressPercent(-5, 800, 2000)).toBe(0);
    expect(progressPercent(NaN, 800, 2000)).toBe(0);
  });
  it("total estimé", () => {
    expect(estimatedTotal(800, 2000)).toBe(800);
    expect(estimatedTotal(0, 2000)).toBe(2000);
    expect(estimatedTotal(0, 0)).toBe(0);
  });
});

describe("progressText", () => {
  it("« 120 pages explorées sur environ 800 »", () => {
    expect(progressText(120, 800, 2000).replace(/[  ]/g, " ")).toBe("120 pages explorées sur environ 800");
  });
  it("singulier et total inconnu", () => {
    expect(progressText(1, 0, 0)).toBe("1 page explorée");
    expect(progressText(0, 0, 0)).toBe("0 page explorée");
  });
});

describe("elapsedLabel", () => {
  const debut = "2026-10-10T10:00:00.000Z";
  const at = (s: number) => new Date(Date.parse(debut) + s * 1000);
  it("secondes, minutes, heures", () => {
    expect(elapsedLabel(debut, at(12))).toBe("12 s");
    expect(elapsedLabel(debut, at(185))).toBe("3 min 05 s");
    expect(elapsedLabel(debut, at(3725))).toBe("1 h 02 min");
  });
  it("now accepte un nombre ; dates absentes, invalides ou dans le futur", () => {
    expect(elapsedLabel(debut, Date.parse(debut) + 59_000)).toBe("59 s");
    expect(elapsedLabel(null, at(5))).toBe("Pas encore démarré");
    expect(elapsedLabel("n'importe quoi", at(5))).toBe("Pas encore démarré");
    expect(elapsedLabel(debut, at(-30))).toBe("0 s");
    expect(formatDuration(NaN)).toBe("0 s");
  });
});
