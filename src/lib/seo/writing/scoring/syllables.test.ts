import { describe, expect, it } from "vitest";
import { countSyllables } from "./syllables";

describe("countSyllables : mots simples (valeur exacte)", () => {
  const exact: [string, number][] = [
    ["maison", 2],
    ["voyage", 2],
    ["assurance", 3],
    ["plomberie", 3],
    ["chauffe-eau", 2],
    ["l'été", 2],
    ["l’été", 2],
    ["beaucoup", 2],
    ["aujourd'hui", 3],
    ["chocolat", 3],
    ["télécharger", 4],
    ["vraiment", 2],
    ["recette", 2],
    ["entreprise", 3],
    ["peut-être", 2],
    ["table", 1],
    ["tables", 1],
    ["parlent", 1],
    ["chat", 1],
    ["tout", 1],
    ["est", 1],
    ["et", 1],
    ["les", 1],
    ["des", 1],
    ["mes", 1],
    ["ses", 1],
    ["quand", 1],
    ["idée", 2],
    ["radio", 3],
    ["créé", 2],
    ["naïf", 2],
    ["aiguille", 2],
    ["gouvernement", 4],
  ];
  it.each(exact)("« %s » vaut %i", (word, expected) => {
    expect(countSyllables(word)).toBe(expected);
  });
});

describe("countSyllables : mots ambigus (tolérance de plus ou moins une syllabe)", () => {
  // Valeur prononcée de référence ; l'heuristique peut s'en écarter d'une syllabe.
  const ambiguous: [string, number][] = [
    ["étudiant", 3],
    ["mayonnaise", 3],
    ["hiérarchie", 4],
    ["pays", 2],
    ["souvenir", 3],
    ["évidemment", 4],
  ];
  it.each(ambiguous)("« %s » proche de %i", (word, expected) => {
    expect(Math.abs(countSyllables(word) - expected)).toBeLessThanOrEqual(1);
  });
});

describe("countSyllables : chiffres", () => {
  it("compte 2 syllabes par tranche de 3 chiffres commencée, au moins 2", () => {
    expect(countSyllables("7")).toBe(2);
    expect(countSyllables("42")).toBe(2);
    expect(countSyllables("100")).toBe(2);
    expect(countSyllables("2026")).toBe(4);
    expect(countSyllables("123456")).toBe(4);
    expect(countSyllables("1234567")).toBe(6);
  });

  it("additionne lettres et chiffres dans un mot mêlé", () => {
    // « 3d » : 2 pour le chiffre ; « d » sans voyelle vaut 0. « 2eme » : 2 + (e, e - muet) = 3.
    expect(countSyllables("3d")).toBe(2);
    expect(countSyllables("2eme")).toBe(3);
    expect(countSyllables("covid19")).toBe(2 + 2);
  });
});

describe("countSyllables : cas limites", () => {
  it("renvoie 0 pour une chaîne sans lettre ni chiffre", () => {
    expect(countSyllables("")).toBe(0);
    expect(countSyllables("   ")).toBe(0);
    expect(countSyllables("...")).toBe(0);
    expect(countSyllables("-'")).toBe(0);
    expect(countSyllables("€")).toBe(0);
  });

  it("renvoie au moins 1 pour tout mot contenant une lettre", () => {
    for (const word of ["x", "tcp", "sncf", "ltd", "psst", "b"]) {
      expect(countSyllables(word)).toBeGreaterThanOrEqual(1);
    }
  });

  it("ne dépend pas de la casse ni de la forme Unicode", () => {
    expect(countSyllables("MAISON")).toBe(2);
    expect(countSyllables("Été")).toBe(2);
    expect(countSyllables("été")).toBe(countSyllables("été"));
    expect(countSyllables("L’ÉTÉ")).toBe(2);
  });

  it("est stable à l'appel répété (mémoïsation) et au-delà de la limite", () => {
    expect(countSyllables("assurance")).toBe(countSyllables("assurance"));
    for (let i = 0; i < 20_500; i += 1) countSyllables(`mot${i}`);
    expect(countSyllables("assurance")).toBe(3);
    expect(countSyllables("plomberie")).toBe(3);
  });
});
