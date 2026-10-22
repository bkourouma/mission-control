import { describe, expect, it } from "vitest";
import { FRENCH_STOPWORDS, isStopword, lightStem, normalizeToken, tokenize, wordTokens } from "./french-text";

describe("FRENCH_STOPWORDS", () => {
  it("contient une liste solide de mots vides sous forme normalisée", () => {
    expect(FRENCH_STOPWORDS.size).toBeGreaterThanOrEqual(220);
    for (const w of ["le", "la", "les", "des", "est", "etait", "avec", "pour", "dans", "mais", "donc", "ou", "ou", "que", "qui", "nous", "vous"]) {
      expect(FRENCH_STOPWORDS.has(w), w).toBe(true);
    }
    for (const w of FRENCH_STOPWORDS) expect(w).toBe(normalizeToken(w));
  });

  it("ne contient aucun mot de contenu courant d'un texte de référencement", () => {
    for (const w of ["referencement", "site", "page", "contenu", "mot", "recherche", "prix", "article", "client"]) {
      expect(FRENCH_STOPWORDS.has(w), w).toBe(false);
    }
  });

  it("isStopword accepte les formes accentuées", () => {
    expect(isStopword("Été")).toBe(true);
    expect(isStopword("À")).toBe(true);
    expect(isStopword("référencement")).toBe(false);
  });
});

describe("normalizeToken", () => {
  it("met en minuscules et retire les accents", () => {
    expect(normalizeToken("Référencement")).toBe("referencement");
    expect(normalizeToken("ÉTÉ")).toBe("ete");
    expect(normalizeToken("Noël")).toBe("noel");
    expect(normalizeToken("cœur")).toBe("coeur");
    expect(normalizeToken("  Ça  ")).toBe("ca");
  });

  it("unifie les apostrophes", () => {
    expect(normalizeToken("l’homme")).toBe("l'homme");
    expect(normalizeToken("l`homme")).toBe("l'homme");
    expect(normalizeToken("lʼhomme")).toBe("l'homme");
  });

  it("supporte les entrées vides", () => {
    expect(normalizeToken("")).toBe("");
    expect(normalizeToken(undefined as unknown as string)).toBe("");
  });
});

describe("tokenize", () => {
  it("retire les mots vides, les nombres seuls et normalise", () => {
    expect(tokenize("Le référencement naturel est une stratégie à long terme.")).toEqual(["referencement", "naturel", "strategie", "long", "terme"]);
    expect(tokenize("En 2024, 35 sites ont gagné des positions")).toEqual(["sites", "gagne", "positions"]);
  });

  it("supprime l'élision : « l'homme » donne « homme »", () => {
    expect(tokenize("L'homme d'affaires qu'il connaît")).toEqual(["homme", "affaires", "connait"]);
    expect(tokenize("l’entreprise et l’équipe")).toEqual(["entreprise", "equipe"]);
  });

  it("garde « aujourd'hui » entier et les mots à trait d'union", () => {
    expect(tokenize("aujourd'hui e-commerce")).toEqual(["aujourd'hui", "e-commerce"]);
    expect(tokenize("un rendez-vous")).toEqual(["rendez-vous"]);
  });

  it("traite les inversions : « a-t-il » n'est pas un mot de contenu", () => {
    expect(tokenize("Que fait-il ? A-t-il fini ? Peut-on y aller ?")).toEqual(["fini", "aller"]);
  });

  it("ne renvoie rien pour un texte vide ou sans lettres", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("... 12 !!")).toEqual([]);
  });

  it("wordTokens garde les mots vides et marque les élisions", () => {
    const t = wordTokens("d'abord l'histoire");
    expect(t.map((x) => x.surface)).toEqual(["d", "abord", "l", "histoire"]);
    expect(t.map((x) => x.elision)).toEqual([true, false, true, false]);
    expect(wordTokens("2024")[0].number).toBe(true);
  });
});

describe("lightStem", () => {
  it("réunit pluriels et singuliers", () => {
    expect(lightStem("sites")).toBe(lightStem("site"));
    expect(lightStem("animaux")).toBe(lightStem("animal"));
    expect(lightStem("journaux")).toBe(lightStem("journal"));
    expect(lightStem("bateaux")).toBe(lightStem("bateau"));
    expect(lightStem("bijoux")).toBe(lightStem("bijou"));
    expect(lightStem("jeux")).toBe(lightStem("jeux"));
  });

  it("réunit féminins et masculins courants", () => {
    expect(lightStem("chanteuse")).toBe(lightStem("chanteur"));
    expect(lightStem("directrice")).toBe(lightStem("directeur"));
    expect(lightStem("active")).toBe(lightStem("actif"));
    expect(lightStem("grande")).toBe(lightStem("grand"));
    expect(lightStem("grandes")).toBe(lightStem("grand"));
    expect(lightStem("bonne")).toBe(lightStem("bon"));
    expect(lightStem("italienne")).toBe(lightStem("italien"));
    expect(lightStem("formée")).toBe(lightStem("formés"));
  });

  it("laisse les mots courts et les mots en « ss » intacts", () => {
    expect(lightStem("bus")).toBe("bus");
    expect(lightStem("gros")).toBe("gro");
    expect(lightStem("succes")).toBe("succ");
    expect(lightStem("classe")).toBe("class");
    expect(lightStem("")).toBe("");
  });

  it("est déterministe et idempotent sur ses propres résultats courants", () => {
    for (const w of ["referencement", "contenus", "rédactrices", "actives"]) {
      expect(lightStem(w)).toBe(lightStem(w));
    }
    expect(lightStem("Référencements")).toBe(lightStem("referencement"));
  });
});
