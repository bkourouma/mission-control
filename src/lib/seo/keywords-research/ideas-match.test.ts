import { describe, expect, it } from "vitest";
import { filterIdeasByMode, ideaMatchesMode, tokenizeForMatch } from "./ideas-match";
import type { KeywordIdea } from "./types";

function idea(keyword: string): KeywordIdea {
  return {
    keyword,
    volume: null,
    difficulty: null,
    difficultyLevel: null,
    intent: null,
    cpc: null,
    competition: null,
    wordCount: keyword.split(" ").length,
    serpFeatures: [],
  };
}

describe("tokenizeForMatch", () => {
  it("minuscules, accents retirés", () => {
    expect(tokenizeForMatch("Assurance Été Où")).toEqual(["assurance", "ete", "ou"]);
  });
  it("apostrophes droites et courbes et traits d'union deviennent des espaces", () => {
    expect(tokenizeForMatch("l'assurance auto")).toEqual(["l", "assurance", "auto"]);
    expect(tokenizeForMatch("l’assurance")).toEqual(["l", "assurance"]);
    expect(tokenizeForMatch("est-ce que")).toEqual(["est", "ce", "que"]);
  });
  it("ponctuation retirée, mots vides conservés", () => {
    expect(tokenizeForMatch("  le prix, de l'auto ? ")).toEqual(["le", "prix", "de", "l", "auto"]);
  });
  it("texte vide", () => {
    expect(tokenizeForMatch("  ...  ")).toEqual([]);
  });
});

describe("mode large", () => {
  const m = (seed: string, kw: string) => ideaMatchesMode("broad", seed, kw);
  it("tous les mots, dans n'importe quel ordre", () => {
    expect(m("assurance auto", "assurance auto pas chère")).toBe(true);
    expect(m("assurance auto", "auto assurance")).toBe(true);
    expect(m("assurance auto", "meilleure auto pour assurance jeune")).toBe(true);
  });
  it("un mot manquant : refusé", () => {
    expect(m("assurance auto", "assurance habitation")).toBe(false);
    expect(m("assurance auto", "auto")).toBe(false);
  });
  it("pluriel et singulier tolérés", () => {
    expect(m("chaussure running", "chaussures de running homme")).toBe(true);
    expect(m("chaussures running", "chaussure running")).toBe(true);
  });
  it("accents, casse, apostrophes ignorés", () => {
    expect(m("assurance auto", "L'Assurance Auto jeune conducteur")).toBe(true);
    expect(m("été", "ete indien")).toBe(true);
  });
  it("départ d'un seul mot et de trois mots", () => {
    expect(m("assurance", "assurance vie")).toBe(true);
    expect(m("assurance", "assureur")).toBe(false);
    expect(m("assurance auto jeune", "jeune conducteur assurance auto")).toBe(true);
    expect(m("assurance auto jeune", "assurance auto")).toBe(false);
  });
  it("pas de fausse tolérance sur les mots courts", () => {
    expect(m("bus", "bu")).toBe(false);
    expect(m("pris", "prix")).toBe(false);
  });
});

describe("mode expression", () => {
  const m = (seed: string, kw: string) => ideaMatchesMode("phrase", seed, kw);
  it("suite de mots dans l'ordre, avec mots avant ou après", () => {
    expect(m("assurance auto", "assurance auto")).toBe(true);
    expect(m("assurance auto", "meilleure assurance auto pas chère")).toBe(true);
    expect(m("assurance auto", "résilier l'assurance auto")).toBe(true);
  });
  it("ordre inversé ou mots séparés : refusé", () => {
    expect(m("assurance auto", "auto assurance")).toBe(false);
    expect(m("assurance auto", "assurance pour auto")).toBe(false);
  });
  it("pluriel toléré", () => {
    expect(m("chaussure running", "chaussures running femme")).toBe(true);
    expect(m("chaussures running", "acheter chaussure running")).toBe(true);
  });
  it("un mot, trois mots", () => {
    expect(m("assurance", "bonne assurance vie")).toBe(true);
    expect(m("assurance auto jeune", "assurance auto jeune conducteur")).toBe(true);
    expect(m("assurance auto jeune", "assurance jeune auto")).toBe(false);
  });
  it("apostrophe : « l'assurance auto » dans l'idée", () => {
    expect(m("l'assurance auto", "tout sur l'assurance auto")).toBe(true);
    expect(m("l assurance auto", "l’assurance auto obligatoire")).toBe(true);
  });
});

describe("mode exacte", () => {
  const m = (seed: string, kw: string) => ideaMatchesMode("exact", seed, kw);
  it("même suite de mots, accents et casse ignorés", () => {
    expect(m("assurance auto", "Assurance Auto")).toBe(true);
    expect(m("été indien", "ete indien")).toBe(true);
    expect(m("l'assurance auto", "l’assurance auto")).toBe(true);
  });
  it("mot en plus ou en moins : refusé", () => {
    expect(m("assurance auto", "assurance auto pas chère")).toBe(false);
    expect(m("assurance auto", "assurance")).toBe(false);
  });
  it("pluriel NON toléré", () => {
    expect(m("chaussure running", "chaussures running")).toBe(false);
  });
  it("ordre différent : refusé", () => {
    expect(m("assurance auto", "auto assurance")).toBe(false);
  });
});

describe("mode questions", () => {
  const m = (seed: string, kw: string) => ideaMatchesMode("questions", seed, kw);
  it("commence par un mot interrogatif et contient un mot du départ", () => {
    expect(m("assurance auto", "comment choisir une assurance auto")).toBe(true);
    expect(m("assurance auto", "Pourquoi l'assurance auto augmente")).toBe(true);
    expect(m("assurance auto", "combien coûte une assurance")).toBe(true);
    expect(m("assurance auto", "où souscrire une assurance auto")).toBe(true);
    expect(m("assurance auto", "est-ce que l'assurance auto est obligatoire")).toBe(true);
  });
  it("sans mot interrogatif en tête : refusé", () => {
    expect(m("assurance auto", "assurance auto comment choisir")).toBe(false);
    expect(m("assurance auto", "prix assurance auto")).toBe(false);
  });
  it("mot interrogatif mais aucun mot du départ : refusé", () => {
    expect(m("assurance auto", "comment cuire des pâtes")).toBe(false);
  });
  it("un mot interrogatif n'est pas un simple préfixe de lettres", () => {
    expect(m("assurance", "commentaire assurance")).toBe(false);
    expect(m("assurance", "quelqu'un assurance")).toBe(false);
  });
  it("pluriel du départ toléré", () => {
    expect(m("chaussure", "quelles chaussures choisir")).toBe(true);
  });
});

describe("mode questions : mots vides et lettres isolées du départ", () => {
  const m = (seed: string, kw: string) => ideaMatchesMode("questions", seed, kw);
  it("« l'assurance » : le « l » ne suffit pas", () => {
    expect(m("l'assurance", "comment faire l'amour")).toBe(false);
    expect(m("l'assurance", "comment choisir l'assurance auto")).toBe(true);
  });
  it("départ composé uniquement de mots vides : rien n'est accepté", () => {
    expect(m("le de la", "comment faire le tour de la ville")).toBe(false);
    expect(m("l'", "pourquoi l'été")).toBe(false);
  });
  it("lettres isolées ignorées", () => {
    expect(m("a b", "comment a b")).toBe(false);
    expect(m("x auto", "comment x marche")).toBe(false);
    expect(m("x auto", "comment choisir une auto")).toBe(true);
  });
  it("accents et apostrophes typographiques", () => {
    expect(m("l’éducation", "pourquoi l’éducation est importante")).toBe(true);
    expect(m("l’éducation", "pourquoi l’école est importante")).toBe(false);
    expect(m("d’où vient l’énergie", "comment produire de l’énergie")).toBe(true);
    expect(m("qu’est-ce que", "qu’est-ce que la vie")).toBe(false);
  });
  it("pluriel en s toujours toléré sur les mots significatifs", () => {
    expect(m("l'assurances", "comment résilier l'assurance")).toBe(true);
  });
  it("les autres modes gardent les mots vides", () => {
    expect(ideaMatchesMode("broad", "l'assurance", "comment faire l'amour")).toBe(false);
    expect(ideaMatchesMode("broad", "le de la", "le tour de la ville")).toBe(true);
  });
});

describe("modes associés et suggestions", () => {
  it("toujours vrai, même sans lien avec le départ", () => {
    expect(ideaMatchesMode("related", "assurance auto", "recette de crêpes")).toBe(true);
    expect(ideaMatchesMode("suggestions", "assurance auto", "recette de crêpes")).toBe(true);
    expect(ideaMatchesMode("related", "", "")).toBe(true);
  });
});

describe("départ inexploitable", () => {
  it("aucun mode strict ne correspond", () => {
    for (const mode of ["broad", "phrase", "exact", "questions"] as const) {
      expect(ideaMatchesMode(mode, "  ?! ", "assurance auto")).toBe(false);
    }
  });
});

describe("filterIdeasByMode", () => {
  const ideas = [idea("assurance auto"), idea("auto assurance moto"), idea("assurance habitation"), idea("assurance auto jeune")];

  it("conserve l'ordre et ne modifie pas le tableau d'origine", () => {
    const copy = [...ideas];
    const out = filterIdeasByMode("phrase", "assurance auto", ideas);
    expect(out.map((i) => i.keyword)).toEqual(["assurance auto", "assurance auto jeune"]);
    expect(ideas).toEqual(copy);
    expect(out).not.toBe(ideas);
  });

  it("large garde l'ordre inversé", () => {
    expect(filterIdeasByMode("broad", "assurance auto", ideas).map((i) => i.keyword)).toEqual([
      "assurance auto",
      "auto assurance moto",
      "assurance auto jeune",
    ]);
  });

  it("related renvoie tout, dans une nouvelle liste", () => {
    const out = filterIdeasByMode("related", "assurance auto", ideas);
    expect(out).toEqual(ideas);
    expect(out).not.toBe(ideas);
  });

  it("liste vide", () => {
    expect(filterIdeasByMode("exact", "a", [])).toEqual([]);
  });
});
