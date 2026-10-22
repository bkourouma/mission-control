import { describe, expect, it } from "vitest";
import { compileTerm, countPhrase, matchTerm, termCredit, TOGETHER_CREDIT } from "./terms";
import { contentLemmas } from "./text";

function compile(term: string) {
  const compiled = compileTerm(term);
  if (!compiled) throw new Error(`terme non compilable : ${term}`);
  return compiled;
}

describe("compileTerm", () => {
  it("renvoie les lemmes de contenu du terme", () => {
    expect(compile("Assurance de voyage")).toEqual({ term: "Assurance de voyage", lemmas: ["assurance", "voyage"] });
    expect(compile("l’Assurances")).toMatchObject({ lemmas: ["assurance"] });
  });

  it("retombe sur les mots vides quand le terme n'est composé que de cela", () => {
    expect(compile("pour tous").lemmas).toEqual(["pour", "tous"]);
    expect(compile("Peut-être").lemmas).toEqual(["peut", "etre"]);
  });

  it("renvoie null pour un terme vide ou sans fragment exploitable", () => {
    expect(compileTerm("")).toBeNull();
    expect(compileTerm("   ")).toBeNull();
    expect(compileTerm("...!?")).toBeNull();
    expect(compileTerm("a")).toBeNull();
  });

  it("conserve les nombres", () => {
    expect(compile("top 10 2026").lemmas).toEqual(["top", "10", "2026"]);
  });
});

describe("matchTerm / termCredit", () => {
  const lemmes = contentLemmas(
    "Une assurance de voyage protège le voyageur. Pour comparer les contrats, le voyage et l'assurance annulation comptent.",
  );

  it("reconnaît l'expression contiguë malgré les mots vides intermédiaires", () => {
    expect(matchTerm(lemmes, compile("assurance voyage"))).toBe("phrase");
    expect(matchTerm(lemmes, compile("assurance de voyage"))).toBe("phrase");
    expect(termCredit(lemmes, compile("assurance de voyage"))).toBe(1);
  });

  it("accepte pluriel et majuscules dans le terme", () => {
    expect(matchTerm(lemmes, compile("Assurances Voyages"))).toBe("phrase");
  });

  it("donne « together » pour l'ordre inversé ou des mots séparés", () => {
    expect(matchTerm(lemmes, compile("annulation voyageur"))).toBe("together");
    expect(matchTerm(lemmes, compile("voyage assurance"))).toBe("phrase");
    expect(matchTerm(lemmes, compile("contrat annulation"))).toBe("together");
    expect(termCredit(lemmes, compile("annulation voyageur"))).toBe(TOGETHER_CREDIT);
    expect(TOGETHER_CREDIT).toBe(0.6);
  });

  it("donne « none » si un lemme manque", () => {
    expect(matchTerm(lemmes, compile("assurance habitation"))).toBe("none");
    expect(termCredit(lemmes, compile("assurance habitation"))).toBe(0);
  });

  it("ne donne jamais « together » pour un terme d'un seul lemme", () => {
    expect(matchTerm(lemmes, compile("voyageur"))).toBe("phrase");
    expect(matchTerm(lemmes, compile("camping"))).toBe("none");
    expect(termCredit(lemmes, compile("camping"))).toBe(0);
  });

  it("gère une suite de lemmes vide et un terme sans lemme", () => {
    expect(matchTerm([], compile("assurance"))).toBe("none");
    expect(matchTerm(lemmes, { term: "", lemmas: [] })).toBe("none");
    expect(termCredit([], compile("assurance voyage"))).toBe(0);
  });

  it("reconnaît un terme fait de mots vides (repli)", () => {
    const l = contentLemmas("pour tous");
    expect(l).toEqual([]);
    expect(matchTerm(["pour", "tous"], compile("pour tous"))).toBe("phrase");
  });

  it("n'est pas trompé par un début de séquence répété", () => {
    const l = ["assurance", "assurance", "voyage"];
    expect(matchTerm(l, compile("assurance voyage"))).toBe("phrase");
  });
});

describe("countPhrase", () => {
  it("compte les occurrences contiguës", () => {
    const l = contentLemmas("Assurance voyage, assurances voyages et assurance annulation. Voyage assurance.");
    expect(countPhrase(l, compile("assurance voyage"))).toBe(2);
    expect(countPhrase(l, compile("voyage assurance"))).toBe(3);
    expect(countPhrase(l, compile("assurance"))).toBe(4);
  });

  it("ne compte pas les occurrences chevauchantes", () => {
    expect(countPhrase(["a1", "a1", "a1"], { term: "x", lemmas: ["a1", "a1"] })).toBe(1);
    expect(countPhrase(["a1", "a1", "a1", "a1"], { term: "x", lemmas: ["a1", "a1"] })).toBe(2);
  });

  it("renvoie 0 sans lemme ou sans occurrence", () => {
    expect(countPhrase([], compile("assurance"))).toBe(0);
    expect(countPhrase(["voyage"], { term: "", lemmas: [] })).toBe(0);
    expect(countPhrase(["voyage"], compile("assurance"))).toBe(0);
  });

  it("traite un terme à un mot sur un texte réaliste", () => {
    const l = contentLemmas(
      "La plomberie moderne utilise des tuyaux en cuivre. Les tuyaux anciens fuient : un tuyau percé coûte cher.",
    );
    expect(countPhrase(l, compile("tuyaux"))).toBe(3);
    expect(countPhrase(l, compile("tuyau cuivre"))).toBe(1);
    expect(countPhrase(l, compile("cuivre cuivre"))).toBe(0);
  });
});
