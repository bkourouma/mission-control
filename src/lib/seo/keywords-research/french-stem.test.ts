import { describe, expect, it } from "vitest";
import {
  contentStems,
  foldAccents,
  FRENCH_STOPWORDS,
  isFrenchStopword,
  stemFrench,
  tokenizeKeyword,
} from "./french-stem";

describe("foldAccents", () => {
  it("retire les accents et cédilles", () => {
    expect(foldAccents("éléphant à côté, garçon où")).toBe("elephant a cote, garcon ou");
    expect(foldAccents("cœur")).toBe("coeur");
    expect(foldAccents("ÉCOLE")).toBe("ECOLE");
  });
});

describe("FRENCH_STOPWORDS", () => {
  it.each(["le", "la", "les", "des", "du", "de", "un", "une", "et", "ou", "en", "au", "aux", "à", "pour", "avec", "sans", "dans", "sur", "l", "d"])(
    "contient « %s »",
    (word) => {
      expect(FRENCH_STOPWORDS.has(word)).toBe(true);
    },
  );
  it("ne contient pas de mot de contenu", () => {
    expect(FRENCH_STOPWORDS.has("assurance")).toBe(false);
    expect(isFrenchStopword("chaussure")).toBe(false);
  });
  it("ignore les accents et la casse", () => {
    expect(isFrenchStopword("À")).toBe(true);
    expect(isFrenchStopword("Apres")).toBe(true);
    expect(isFrenchStopword("OÙ")).toBe(true);
  });
});

describe("tokenizeKeyword", () => {
  it("traite apostrophes et traits d'union comme des séparateurs", () => {
    expect(tokenizeKeyword("l'assurance")).toEqual(["l", "assurance"]);
    expect(tokenizeKeyword("l’assurance")).toEqual(["l", "assurance"]);
    expect(tokenizeKeyword("porte-monnaie")).toEqual(["porte", "monnaie"]);
  });
  it("passe en minuscules, retire la ponctuation, garde les accents", () => {
    expect(tokenizeKeyword("  Électricité, (Prix) ! ")).toEqual(["électricité", "prix"]);
    expect(tokenizeKeyword("a  b\tc")).toEqual(["a", "b", "c"]);
  });
  it("garde les chiffres et renvoie [] pour une chaîne vide", () => {
    expect(tokenizeKeyword("iphone 15 pro")).toEqual(["iphone", "15", "pro"]);
    expect(tokenizeKeyword("  ...  ")).toEqual([]);
  });
});

describe("stemFrench", () => {
  const same: [string, string[]][] = [
    ["chaussures", ["chaussure"]],
    ["voitures", ["voiture"]],
    ["cheval", ["chevaux"]],
    ["actif", ["active", "actives", "actifs"]],
    ["assurance", ["assurances"]],
    ["jeu", ["jeux"]],
    ["journal", ["journaux"]],
    ["cuisine", ["cuisiner", "cuisines"]],
    ["directeur", ["directrice", "directeurs", "directrices"]],
    ["chanteur", ["chanteuse", "chanteuses"]],
    ["bateau", ["bateaux"]],
    ["gratuit", ["gratuite", "gratuites"]],
    ["ville", ["villes"]],
    ["recette", ["recettes"]],
    ["electrique", ["électriques", "électrique"]],
  ];
  it.each(same)("« %s » et ses variantes ont la même racine", (base, variants) => {
    for (const variant of variants) expect(stemFrench(variant)).toBe(stemFrench(base));
  });

  it("donne des racines précises sur les règles documentées", () => {
    expect(stemFrench("chevaux")).toBe("cheval");
    expect(stemFrench("actives")).toBe("actif");
    expect(stemFrench("directrice")).toBe("directeur");
    expect(stemFrench("chanteuse")).toBe("chanteur");
    expect(stemFrench("rapidement")).toBe("rapid");
    expect(stemFrench("application")).toBe("applicat");
    expect(stemFrench("manger")).toBe("mang");
    expect(stemFrench("bateaux")).toBe("bateau");
  });

  it.each(["prix", "bois", "pays", "gaz", "voix", "choix", "souris", "temps"])("« %s » n'est pas mutilé", (word) => {
    expect(stemFrench(word)).toBe(word);
  });

  it("ne tronque pas les mots de moins de 4 lettres", () => {
    expect(stemFrench("les")).toBe("les");
    expect(stemFrench("bus")).toBe("bus");
    expect(stemFrench("vie")).toBe("vie");
    expect(stemFrench("sac")).toBe("sac");
  });

  it("reste prudent : -ement court, -ier, -er court", () => {
    expect(stemFrench("vêtement")).toBe("vetement");
    expect(stemFrench("cahier")).toBe("cahier");
    expect(stemFrench("hiver")).toBe("hiver");
  });

  it("renvoie une racine sans accents et en minuscules", () => {
    expect(stemFrench("ÉNERGIES")).toBe("energi");
    expect(stemFrench("Électricité")).toBe("electricit");
  });

  it("laisse intacts les mots contenant des chiffres ou autres signes", () => {
    expect(stemFrench("2024")).toBe("2024");
    expect(stemFrench("iphone15s")).toBe("iphone15s");
  });

  it("est stable (appel répété)", () => {
    expect(stemFrench("chaussures")).toBe(stemFrench("chaussures"));
  });
});

describe("contentStems", () => {
  it("retire les mots vides et ramène à des racines", () => {
    expect(contentStems("l'assurance auto pour les jeunes")).toEqual(["assuranc", "auto", "jeun"]);
  });
  it("supprime les doublons en gardant l'ordre", () => {
    expect(contentStems("chaussure chaussures de running chaussure")).toEqual(["chaussur", "running"]);
  });
  it("renvoie [] si tout est vide ou mot vide", () => {
    expect(contentStems("pour les")).toEqual([]);
    expect(contentStems("")).toEqual([]);
  });
  it("traite deux formulations équivalentes de la même façon", () => {
    expect([...contentStems("assurance auto jeune")].sort()).toEqual([...contentStems("jeune assurance auto")].sort());
  });
});
