import { describe, expect, it } from "vitest";
import { countSyllables, FRENCH_STOPWORDS, isStopword, lightStem, normalizeToken, splitSentences, tokenize, wordTokens } from "./french-text";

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

describe("splitSentences", () => {
  it("découpe un paragraphe simple", () => {
    expect(splitSentences("Il pleut. Nous restons à la maison ! Pourquoi sortir ? Parce qu'il le faut.")).toEqual([
      "Il pleut.",
      "Nous restons à la maison !",
      "Pourquoi sortir ?",
      "Parce qu'il le faut.",
    ]);
  });

  it("ne coupe pas après les abréviations de civilité", () => {
    expect(splitSentences("M. Dupont a rencontré Mme Martin et le Dr Leroy. Ils ont discuté longuement.")).toEqual([
      "M. Dupont a rencontré Mme Martin et le Dr Leroy.",
      "Ils ont discuté longuement.",
    ]);
    expect(splitSentences("Voir Mme. Durand puis Mlle. Roux. Fin.")).toHaveLength(2);
  });

  it("ne coupe pas les nombres décimaux ni les initiales", () => {
    expect(splitSentences("Le taux passe de 3,5 à 4,25 pour cent. C'est une hausse. Jean A. Dupont approuve.")).toEqual([
      "Le taux passe de 3,5 à 4,25 pour cent.",
      "C'est une hausse.",
      "Jean A. Dupont approuve.",
    ]);
    expect(splitSentences("La version 3.5 est sortie. Elle corrige tout.")).toHaveLength(2);
  });

  it("gère les points de suspension", () => {
    expect(splitSentences("Il hésite... puis il part. Elle reste… Il revient.")).toEqual(["Il hésite... puis il part.", "Elle reste…", "Il revient."]);
    expect(splitSentences("Et alors... Rien ne bouge.")).toEqual(["Et alors...", "Rien ne bouge."]);
  });

  it("garde les guillemets avec leur phrase", () => {
    expect(splitSentences("Elle a dit : « Je viens demain. » Puis elle est partie.")).toEqual([
      "Elle a dit : « Je viens demain. »",
      "Puis elle est partie.",
    ]);
    expect(splitSentences('Il répond "non !" Elle insiste.')).toEqual(['Il répond "non !"', "Elle insiste."]);
  });

  it("coupe après « etc. » seulement devant une majuscule", () => {
    expect(splitSentences("Prévoyez le pain, le vin, etc. Ensuite on part.")).toHaveLength(2);
    expect(splitSentences("Prévoyez le pain, le vin, etc. pour la fête.")).toHaveLength(1);
  });

  it("traite chaque ligne comme une phrase distincte (titres, listes)", () => {
    expect(splitSentences("Titre de la page\nUn premier paragraphe. Un second.\n- élément de liste")).toEqual([
      "Titre de la page",
      "Un premier paragraphe.",
      "Un second.",
      "- élément de liste",
    ]);
  });

  it("renvoie un tableau vide pour un texte vide", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("  \n \n")).toEqual([]);
  });

  it("garde une dernière phrase sans ponctuation", () => {
    expect(splitSentences("Bonjour à tous. Merci d'être là")).toEqual(["Bonjour à tous.", "Merci d'être là"]);
  });
});

describe("countSyllables", () => {
  const cases: [string, number][] = [
    ["le", 1],
    ["chat", 1],
    ["maison", 2],
    ["pomme", 1],
    ["table", 1],
    ["tables", 1],
    ["école", 2],
    ["idée", 2],
    ["idées", 2],
    ["été", 2],
    ["naïf", 2],
    ["noël", 2],
    ["créer", 2],
    ["poème", 2],
    ["avion", 2],
    ["nation", 2],
    ["information", 4],
    ["situation", 3],
    ["ordinateur", 4],
    ["référencement", 4],
    ["voyage", 2],
    ["payer", 2],
    ["queue", 1],
    ["vie", 1],
    ["joie", 1],
    ["beaucoup", 2],
    ["eau", 1],
    ["oiseau", 2],
    ["aujourd'hui", 3],
    ["l'homme", 1],
    ["qu'il", 1],
    ["j'ai", 1],
    ["peut-être", 2],
    ["diamant", 3],
    ["système", 2],
  ];
  for (const [word, n] of cases) {
    it(`« ${word} » compte ${n} syllabe(s)`, () => {
      expect(countSyllables(word)).toBe(n);
    });
  }

  it("le « ent » des verbes est muet, celui des noms et adverbes est prononcé", () => {
    expect(countSyllables("parlent")).toBe(1);
    expect(countSyllables("mangent")).toBe(1);
    expect(countSyllables("arrivent")).toBe(2);
    expect(countSyllables("étudient")).toBe(3);
    expect(countSyllables("souvent")).toBe(2);
    expect(countSyllables("vent")).toBe(1);
    expect(countSyllables("moment")).toBe(2);
    expect(countSyllables("rapidement")).toBe(3);
    expect(countSyllables("argent")).toBe(2);
  });

  it("un nombre compte pour une syllabe et un mot vide de lettres pour zéro", () => {
    expect(countSyllables("2024")).toBe(1);
    expect(countSyllables("")).toBe(0);
    expect(countSyllables("...")).toBe(0);
  });

  it("compte au moins une syllabe pour un mot sans voyelle", () => {
    expect(countSyllables("psst")).toBe(1);
    expect(countSyllables("SNCF")).toBe(1);
  });

  it("est insensible à la casse et aux apostrophes typographiques", () => {
    expect(countSyllables("L’HOMME")).toBe(countSyllables("l'homme"));
    expect(countSyllables("RÉFÉRENCEMENT")).toBe(countSyllables("référencement"));
  });
});
