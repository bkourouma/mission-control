import { describe, expect, it } from "vitest";
import { AI_USAGES } from "@/lib/seo/ai/types";
import {
  callCountLabel,
  capSavedMessage,
  formatCapField,
  formatDollars,
  isCapUnchanged,
  levelBarClass,
  levelLabel,
  parseCapInput,
  progressValueText,
  spendPercent,
  usageLabel,
  usageLines,
} from "./ai-settings-logic";

describe("AI_USAGES", () => {
  it("place report, rewrite, paraphrase et chat juste avant other et leur donne un libellé propre", () => {
    const i = AI_USAGES.indexOf("report");
    expect(i).toBeGreaterThan(-1);
    expect(AI_USAGES.slice(i)).toEqual(["report", "rewrite", "paraphrase", "chat", "other"]);
    expect(usageLabel("rewrite")).toBe("Réécriture anti-reprise");
    expect(usageLabel("paraphrase")).toBe("Reformulations (paraphrase)");
    for (const u of AI_USAGES) expect(usageLabel(u) === "Autre").toBe(u === "other");
  });
  it("donne au usage « chat » le libellé de la discussion avec le superviseur", () => {
    expect(usageLabel("chat")).toBe("Discussion avec le superviseur");
    expect(usageLines({ chat: 1.5 }).map((l) => [l.label, l.costUsd])).toEqual([["Discussion avec le superviseur", 1.5]]);
  });
});

describe("usageLabel", () => {
  it("traduit les usages connus", () => {
    expect(usageLabel("brief")).toBe("Brief");
    expect(usageLabel("topics")).toBe("Sujets");
    expect(usageLabel("article")).toBe("Article");
    expect(usageLabel("command")).toBe("Commandes");
    expect(usageLabel("titles")).toBe("Titres et descriptions");
    expect(usageLabel("optimize")).toBe("Optimisation de page");
    expect(usageLabel("visibility")).toBe("Visibilité IA");
    expect(usageLabel("report")).toBe("Résumé de rapport");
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
  it("reconnaît l'usage « report » (résumé de rapport)", () => {
    expect(usageLines({ report: 2, mystere: 1 }).map((l) => [l.label, l.costUsd])).toEqual([["Résumé de rapport", 2], ["Autre", 1]]);
  });
  it("renvoie une liste vide sans dépense", () => {
    expect(usageLines({})).toEqual([]);
  });
});

describe("parseCapInput", () => {
  const ok = (text: string) => {
    const r = parseCapInput(text);
    return r.ok ? r.value : r.error;
  };
  it("accepte virgule, point, espaces et symbole $", () => {
    expect(ok("40")).toBe(40);
    expect(ok("40,5")).toBe(40.5);
    expect(ok("40.50")).toBe(40.5);
    expect(ok(" 12,34 $ ")).toBe(12.34);
    expect(ok("$25")).toBe(25);
    expect(ok("1 000")).toBe(1000);
  });
  it("arrondit au centime", () => {
    expect(ok("1,234")).toBe(1.23);
    expect(ok("1,236")).toBe(1.24);
  });
  it("refuse 0 et ce qui arrondit à 0", () => {
    expect(parseCapInput("0").ok).toBe(false);
    expect(parseCapInput("0,001").ok).toBe(false);
    expect(ok("0")).toContain("supérieur à 0");
  });
  it("accepte 0,01 et 1 000, refuse 1 000,01", () => {
    expect(ok("0,01")).toBe(0.01);
    expect(ok("1000")).toBe(1000);
    expect(ok("1000,01")).toContain("dépasser");
  });
  it("refuse texte, vide, négatif et formats ambigus", () => {
    expect(ok("")).toContain("Saisissez un montant");
    expect(ok("   ")).toContain("Saisissez un montant");
    expect(ok("abc")).toContain("en dollars");
    expect(parseCapInput("-5").ok).toBe(false);
    expect(parseCapInput("1,2,3").ok).toBe(false);
    expect(parseCapInput("1e3").ok).toBe(false);
  });
});

describe("saisie du plafond", () => {
  it("formate le champ", () => {
    expect(formatCapField(40)).toBe("40,00");
    expect(formatCapField(12.5)).toBe("12,50");
    expect(formatCapField(null)).toBe("");
    expect(formatCapField(0)).toBe("");
  });
  it("détecte une saisie inchangée", () => {
    expect(isCapUnchanged("40,00", 40)).toBe(true);
    expect(isCapUnchanged("40", 40)).toBe(true);
    expect(isCapUnchanged("41", 40)).toBe(false);
    expect(isCapUnchanged("abc", 40)).toBe(false);
    expect(isCapUnchanged("40", null)).toBe(false);
  });
  it("compose la confirmation", () => {
    expect(capSavedMessage(40)).toBe("Plafond enregistré : 40,00 $");
  });
});
