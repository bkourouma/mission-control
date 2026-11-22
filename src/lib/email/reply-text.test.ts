import { describe, expect, it } from "vitest";
import { bodyWithoutSignature, parseRecipients, splitRecipients, unparsedRecipients, withSignature } from "@/lib/email/reply-text";

describe("bodyWithoutSignature", () => {
  it("ne garde que ce que l'utilisateur a écrit", () => {
    expect(bodyWithoutSignature("Oui, validé.\n\n-- \nBaba\nEnvol IA")).toBe("Oui, validé.");
  });
  it("détecte un message réduit à la signature", () => {
    expect(bodyWithoutSignature(withSignature("", "Baba"))).toBe("");
    expect(bodyWithoutSignature("  \n")).toBe("");
  });
  it("garde tout s'il n'y a pas de signature", () => {
    expect(bodyWithoutSignature("Bonjour\ntout le monde")).toBe("Bonjour\ntout le monde");
  });
});

describe("parseRecipients", () => {
  it("accepte virgules, points-virgules, espaces et « Nom <adresse> »", () => {
    expect(parseRecipients("a@x.com, Bob <B@Y.fr>; c@z.org  d@w.io")).toEqual(["a@x.com", "b@y.fr", "c@z.org", "d@w.io"]);
  });
  it("dédoublonne et ignore le bruit", () => {
    expect(parseRecipients("a@x.com a@x.com pas-une-adresse")).toEqual(["a@x.com"]);
    expect(parseRecipients("")).toEqual([]);
  });
});

describe("unparsedRecipients", () => {
  it("repère les morceaux sans adresse", () => {
    expect(unparsedRecipients("pas-une-adresse")).toEqual(["pas-une-adresse"]);
    expect(unparsedRecipients("a@x.com, oubli ; Bob <b@y.fr>")).toEqual(["oubli"]);
  });
  it("ne signale rien pour une saisie valide ou vide", () => {
    expect(unparsedRecipients("a@x.com, Bob <B@Y.fr>; c@z.org  d@w.io")).toEqual([]);
    expect(unparsedRecipients("  ,  ")).toEqual([]);
    expect(unparsedRecipients("")).toEqual([]);
  });
});

describe("destinataires dont le nom contient une virgule", () => {
  it("nom entre guillemets : une seule adresse, rien de signalé", () => {
    expect(parseRecipients('"Dupont, Jean" <j@x.fr>')).toEqual(["j@x.fr"]);
    expect(unparsedRecipients('"Dupont, Jean" <j@x.fr>')).toEqual([]);
  });
  it("nom à la Outlook (« Nom, Prénom <adresse> ») : rien de signalé", () => {
    expect(parseRecipients("Dupont, Jean <j@x.fr>")).toEqual(["j@x.fr"]);
    expect(unparsedRecipients("Dupont, Jean <j@x.fr>")).toEqual([]);
    expect(splitRecipients("Dupont, Jean <j@x.fr>")).toEqual(["Dupont, Jean <j@x.fr>"]);
  });
  it("un vrai oubli après un nom entre guillemets reste signalé", () => {
    expect(parseRecipients('"Dupont, Jean" <j@x.fr>, kadi')).toEqual(["j@x.fr"]);
    expect(unparsedRecipients('"Dupont, Jean" <j@x.fr>, kadi')).toEqual(["kadi"]);
  });
  it("point-virgule puis nom entre guillemets", () => {
    expect(parseRecipients('a@x.fr; "B, C" <b@y.fr>')).toEqual(["a@x.fr", "b@y.fr"]);
    expect(unparsedRecipients('a@x.fr; "B, C" <b@y.fr>')).toEqual([]);
  });
  it("après un point-virgule, un morceau sans adresse n'est pas recollé au nom suivant", () => {
    expect(unparsedRecipients("oubli ; Bob <b@y.fr>")).toEqual(["oubli"]);
    expect(unparsedRecipients("oubli\nBob <b@y.fr>")).toEqual(["oubli"]);
  });
  it("séparateur à l'intérieur des chevrons", () => {
    expect(unparsedRecipients("Bob <b,c@y.fr>")).toEqual([]);
  });
});

describe("saisies diverses", () => {
  it("adresses nues multiples", () => {
    expect(parseRecipients("a@x.fr,b@y.fr;c@z.fr d@w.fr")).toEqual(["a@x.fr", "b@y.fr", "c@z.fr", "d@w.fr"]);
    expect(unparsedRecipients("a@x.fr,b@y.fr;c@z.fr d@w.fr")).toEqual([]);
  });
  it("espaces et retours à la ligne", () => {
    const input = "  a@x.fr ,\n\n  Dupont,\n Jean <j@x.fr>  ;\r\n  kadi \n";
    expect(parseRecipients(input)).toEqual(["a@x.fr", "j@x.fr"]);
    expect(unparsedRecipients(input)).toEqual(["kadi"]);
  });
  it("chaîne vide ou blanche", () => {
    for (const input of ["", "   ", "\n", " , ; \n "]) {
      expect(parseRecipients(input)).toEqual([]);
      expect(unparsedRecipients(input)).toEqual([]);
    }
  });
  it("guillemet ou chevron jamais refermé : ne plante pas et n'avale pas la suite", () => {
    expect(() => unparsedRecipients('"Dupont, Jean <j@x.fr>')).not.toThrow();
    expect(parseRecipients('"Dupont, Jean <j@x.fr>')).toEqual(["j@x.fr"]);
    expect(unparsedRecipients('"Dupont, Jean <j@x.fr>')).toEqual([]);
    expect(unparsedRecipients('"kadi, a@x.fr')).toEqual(['"kadi']);
    expect(unparsedRecipients("Bob <b@y.fr, kadi")).toEqual(["kadi"]);
    expect(parseRecipients('"')).toEqual([]);
    expect(unparsedRecipients('"')).toEqual(['"']);
  });
});

describe("cohérence entre parseRecipients et unparsedRecipients", () => {
  const inputs = [
    '"Dupont, Jean" <j@x.fr>',
    "Dupont, Jean <j@x.fr>",
    '"Dupont, Jean" <j@x.fr>, kadi',
    'a@x.fr; "B, C" <b@y.fr>',
    "a@x.com, oubli ; Bob <b@y.fr>",
    "a@x.fr,b@y.fr;c@z.fr d@w.fr",
    "  a@x.fr ,\n\n  Dupont,\n Jean <j@x.fr>  ;\r\n  kadi \n",
    '"Dupont, Jean <j@x.fr>',
    "Bob <b@y.fr, kadi",
    "",
  ];
  it.each(inputs)("chaque morceau de %j est soit un destinataire extrait, soit signalé", (input) => {
    const pieces = splitRecipients(input);
    const flagged = unparsedRecipients(input);
    const withAddress = pieces.filter((p) => !flagged.includes(p));
    // Toute la saisie (hors séparateurs et blancs) est couverte par les morceaux.
    expect(pieces.join("").replace(/[\s,;]/g, "")).toBe(input.replace(/[\s,;]/g, ""));
    // Les adresses extraites sont exactement celles des morceaux non signalés, et chacun en donne au moins une.
    const fromPieces = withAddress.map((p) => parseRecipients(p));
    expect(fromPieces.every((a) => a.length > 0)).toBe(true);
    expect([...new Set(fromPieces.flat())]).toEqual(parseRecipients(input));
    expect(flagged.every((p) => parseRecipients(p).length === 0)).toBe(true);
  });
});

describe("unparsedRecipients : noms que parseRecipients exploite, plus de faux positifs", () => {
  // Chaque saisie donne bien l'adresse voulue (extraction inchangée) et ne doit plus rien signaler.
  const valides: Array<[string, string[]]> = [
    ["j@x.fr (Dupont, Jean)", ["j@x.fr"]], // commentaire RFC 5322 : les parenthèses groupent
    ["(Dupont, Jean) j@x.fr", ["j@x.fr"]],
    ["Dupont, Jean j@x.fr", ["j@x.fr"]], // nom puis adresse nue
    ["Dupont, Jean, Jr. <j@x.fr>", ["j@x.fr"]], // suite de fragments rattachée au morceau avec adresse
    ["Dupont, Jean\n<j@x.fr>", ["j@x.fr"]], // nom sur une ligne, adresse entre chevrons sur la suivante
    ["a@x.fr; Dupont, Jean, Jr. <j@x.fr>, b@y.fr", ["a@x.fr", "j@x.fr", "b@y.fr"]],
  ];
  it.each(valides)("%j : rien de signalé, adresses extraites inchangées", (input, adresses) => {
    expect(parseRecipients(input)).toEqual(adresses);
    expect(unparsedRecipients(input)).toEqual([]);
  });

  it("restent signalés : fragment final, fragment avant un point-virgule, saisie sans adresse", () => {
    expect(unparsedRecipients("a@x.fr, kadi")).toEqual(["kadi"]);
    expect(unparsedRecipients("oubli ; Bob <b@y.fr>")).toEqual(["oubli"]);
    expect(unparsedRecipients("pas-une-adresse")).toEqual(["pas-une-adresse"]);
    expect(unparsedRecipients("Dupont, Jean, Jr.")).toEqual(["Dupont", "Jean", "Jr."]);
  });

  it("restent signalés : un fragment suivi d'une adresse NUE, ou d'un autre nom après un retour à la ligne", () => {
    expect(unparsedRecipients("kadi, b@y.fr")).toEqual(["kadi"]);
    expect(unparsedRecipients("kadi\nb@y.fr")).toEqual(["kadi"]);
    expect(unparsedRecipients("oubli\nBob <b@y.fr>")).toEqual(["oubli"]);
  });

  it("une suite coupée par un point-virgule : seule la partie avant le point-virgule est signalée", () => {
    expect(unparsedRecipients("oubli; Dupont, Jean <j@x.fr>")).toEqual(["oubli"]);
    expect(unparsedRecipients("a, b ; Dupont, Jean <j@x.fr>")).toEqual(["a", "b"]);
  });

  it("parenthèse jamais refermée : traitée comme un caractère ordinaire, l'oubli suivant reste signalé", () => {
    expect(parseRecipients("(note j@x.fr, kadi")).toEqual(["j@x.fr"]);
    expect(unparsedRecipients("(note j@x.fr, kadi")).toEqual(["kadi"]);
  });
});
