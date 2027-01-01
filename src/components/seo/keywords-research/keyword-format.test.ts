import { describe, expect, it } from "vitest";
import { DIFFICULTY_LEVELS } from "@/lib/seo/keywords-research/types";
import {
  DIFFICULTY_TONE_CLASSES,
  competitionLabel,
  dataDateLabel,
  formatCompetition,
  formatCpcUsd,
  formatKd,
  formatUsd,
  formatVolume,
  intentLabel,
} from "./keyword-format";

const norm = (s: string) => s.replace(/[  ]/g, " ");

describe("formatVolume", () => {
  it("sépare les milliers à la française", () => {
    expect(norm(formatVolume(12100))).toBe("12 100");
    expect(formatVolume(0)).toBe("0");
  });
  it("volume inconnu : tiret, jamais 0", () => {
    expect(formatVolume(null)).toBe("—");
    expect(formatVolume(Number.NaN)).toBe("—");
  });
});

describe("formatCpcUsd", () => {
  it("dollars à la française", () => {
    expect(norm(formatCpcUsd(1.25))).toBe("1,25 $");
    expect(norm(formatCpcUsd(0))).toBe("0,00 $");
  });
  it("inconnu : tiret", () => {
    expect(formatCpcUsd(null)).toBe("—");
  });
});

describe("formatKd", () => {
  it("arrondit et borne entre 0 et 100", () => {
    expect(formatKd(41.6)).toBe("42");
    expect(formatKd(150)).toBe("100");
    expect(formatKd(-3)).toBe("0");
    expect(formatKd(0)).toBe("0");
  });
  it("inconnu : tiret", () => {
    expect(formatKd(null)).toBe("—");
  });
});

describe("formatCompetition et competitionLabel", () => {
  it("densité à deux décimales", () => {
    expect(formatCompetition(0.35)).toBe("0,35");
    expect(formatCompetition(1)).toBe("1,00");
    expect(formatCompetition(null)).toBe("—");
  });
  it("seuils 0,34 et 0,67", () => {
    expect(competitionLabel(0)).toBe("Faible");
    expect(competitionLabel(0.33)).toBe("Faible");
    expect(competitionLabel(0.34)).toBe("Moyenne");
    expect(competitionLabel(0.66)).toBe("Moyenne");
    expect(competitionLabel(0.67)).toBe("Forte");
    expect(competitionLabel(1)).toBe("Forte");
    expect(competitionLabel(null)).toBe("—");
  });
});

describe("intentLabel", () => {
  it("libellés français", () => {
    expect(intentLabel("informational")).toBe("Informationnelle");
    expect(intentLabel("transactional")).toBe("Transactionnelle");
  });
  it("inconnue : tiret", () => {
    expect(intentLabel(null)).toBe("—");
  });
});

describe("dataDateLabel", () => {
  it("garde la date seule", () => {
    expect(dataDateLabel("2026-10-22")).toBe("données du 22/10/2026");
    expect(dataDateLabel("2026-10-22T08:15:00.000Z")).toBe("données du 22/10/2026");
    expect(dataDateLabel("bientôt")).toBe("données du bientôt");
  });
});

describe("formatUsd", () => {
  it("4 décimales sous 1 $, 2 au-delà", () => {
    expect(norm(formatUsd(0.096))).toBe("0,0960 $");
    expect(norm(formatUsd(0))).toBe("0,0000 $");
    expect(norm(formatUsd(12.5))).toBe("12,50 $");
  });
  it("valeur invalide : tiret", () => {
    expect(formatUsd(Number.NaN)).toBe("—");
  });
});

describe("DIFFICULTY_TONE_CLASSES", () => {
  it("couvre les six tons avec des classes distinctes", () => {
    const tones = DIFFICULTY_LEVELS.map((l) => l.tone);
    expect(new Set(tones).size).toBe(6);
    const texts = new Set<string>();
    for (const tone of tones) {
      const c = DIFFICULTY_TONE_CLASSES[tone];
      expect(c.text).toMatch(/^text-/);
      expect(c.bg).toMatch(/^bg-/);
      expect(c.border).toMatch(/^border-/);
      expect(c.bar).toMatch(/^bg-/);
      texts.add(`${c.text} ${c.bg} ${c.border}`);
    }
    expect(texts.size).toBe(6);
  });
});
