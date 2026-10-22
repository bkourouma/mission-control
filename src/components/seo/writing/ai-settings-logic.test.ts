import { describe, expect, it } from "vitest";
import { callCountLabel, formatDollars, levelBarClass, levelLabel, progressValueText, spendPercent, usageLabel, usageLines } from "./ai-settings-logic";

describe("usageLabel", () => {
  it("traduit les usages connus", () => {
    expect(usageLabel("brief")).toBe("Brief");
    expect(usageLabel("topics")).toBe("Sujets");
    expect(usageLabel("article")).toBe("Article");
    expect(usageLabel("command")).toBe("Commandes");
    expect(usageLabel("titles")).toBe("Titres et descriptions");
    expect(usageLabel("optimize")).toBe("Optimisation de page");
    expect(usageLabel("other")).toBe("Autre");
  });
  it("renvoie « Autre » pour un usage inconnu", () => {
    expect(usageLabel("inconnu")).toBe("Autre");
    expect(usageLabel("constructor")).toBe("Autre");
  });
});

describe("formatDollars", () => {
  it("formate avec 2 décimales et virgule", () => {
    expect(formatDollars(12.5)).toBe("12,50\u00a0$");
    expect(formatDollars(0)).toBe("0,00\u00a0$");
    expect(formatDollars(30)).toBe("30,00\u00a0$");
    expect(formatDollars(1234.567)).toBe("1\u202f234,57\u00a0$");
  });
  it("neutralise les valeurs invalides ou négatives", () => {
    expect(formatDollars(Number.NaN)).toBe("0,00\u00a0$");
    expect(formatDollars(-3)).toBe("0,00\u00a0$");
  });
});

describe("spendPercent", () => {
  it("calcule un pourcentage entier", () => {
    expect(spendPercent(15, 30)).toBe(50);
    expect(spendPercent(0, 30)).toBe(0);
  });
  it("borne entre 0 et 100", () => {
    expect(spendPercent(45, 30)).toBe(100);
    expect(spendPercent(-5, 30)).toBe(0);
  });
  it("gère un plafond nul", () => {
    expect(spendPercent(0, 0)).toBe(0);
    expect(spendPercent(2, 0)).toBe(100);
  });
});

describe("niveaux", () => {
  it("donne un texte par niveau", () => {
    expect(levelLabel("ok")).toBe("Dans la limite");
    expect(levelLabel("warning")).toBe("Proche du plafond");
    expect(levelLabel("reached")).toBe("Plafond atteint");
  });
  it("donne une couleur de barre par niveau", () => {
    expect(levelBarClass("reached")).toBe("bg-destructive");
    expect(levelBarClass("warning")).toBe("bg-amber-500");
    expect(levelBarClass("ok")).toBe("bg-primary");
  });
  it("décrit la progression pour les lecteurs d'écran", () => {
    expect(progressValueText(12.5, 30)).toBe("12,50\u00a0$ sur 30,00\u00a0$ (42 %)");
  });
});

describe("callCountLabel", () => {
  it("accorde au singulier et au pluriel", () => {
    expect(callCountLabel(0)).toBe("0 appel");
    expect(callCountLabel(1)).toBe("1 appel");
    expect(callCountLabel(12)).toBe("12 appels");
  });
});

describe("usageLines", () => {
  it("trie par coût décroissant et regroupe les usages inconnus sous « Autre »", () => {
    const lines = usageLines({ article: 3, brief: 1, mystere: 0.5, other: 0.25, topics: 0 });
    expect(lines.map((l) => [l.label, l.costUsd])).toEqual([
      ["Article", 3],
      ["Brief", 1],
      ["Autre", 0.75],
    ]);
  });
  it("renvoie une liste vide sans dépense", () => {
    expect(usageLines({})).toEqual([]);
  });
});
