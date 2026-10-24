import { describe, expect, it } from "vitest";
import { tokenize } from "./index";

const norms = (text: string) => tokenize(text).map((t) => t.norm);
const sliced = (text: string) => tokenize(text).map((t) => text.slice(t.start, t.end));

describe("tokenize — mots", () => {
  it("texte vide ou sans mot", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("  \n\t ... !!! — 😀")).toEqual([]);
  });

  it("mots simples, positions exactes (end exclu)", () => {
    const text = "Bonjour le monde";
    expect(tokenize(text)).toEqual([
      { norm: "bonjour", start: 0, end: 7, quoted: false },
      { norm: "le", start: 8, end: 10, quoted: false },
      { norm: "monde", start: 11, end: 16, quoted: false },
    ]);
  });

  it("la ponctuation et les séparateurs HTML aplatis ne font pas partie des mots", () => {
    const text = "Un,\ndeux;\ttrois quatre.  (cinq)";
    expect(sliced(text)).toEqual(["Un", "deux", "trois", "quatre", "cinq"]);
  });

  it("casse et accents normalisés, positions sur le texte d'origine", () => {
    const text = "Éléphant ÉTÉ œuvre";
    expect(norms(text)).toEqual(["elephant", "ete", "oeuvre"]);
    expect(sliced(text)).toEqual(["Éléphant", "ÉTÉ", "œuvre"]);
  });

  it("accents décomposés (NFD) : marques combinantes incluses dans le mot", () => {
    const text = "été près";
    const tokens = tokenize(text);
    expect(tokens.map((t) => t.norm)).toEqual(["ete", "pres"]);
    expect(text.slice(tokens[0].start, tokens[0].end)).toBe("été");
    expect(text.slice(tokens[1].start, tokens[1].end)).toBe("près");
    expect(norms("été près".normalize("NFD"))).toEqual(norms("été près"));
  });

  it("apostrophes internes (droite, typographique, U+02BC) : un seul mot", () => {
    expect(norms("l'été")).toEqual(["l'ete"]);
    expect(norms("l’été")).toEqual(["l'ete"]);
    expect(norms("lʼété")).toEqual(["l'ete"]);
    expect(norms("aujourd’hui")).toEqual(["aujourd'hui"]);
    expect(tokenize("aujourd'hui")).toHaveLength(1);
  });

  it("apostrophe en bord de mot : ne fait pas partie du mot", () => {
    const text = "'bonjour' dit-il";
    const tokens = tokenize(text);
    expect(text.slice(tokens[0].start, tokens[0].end)).toBe("bonjour");
  });

  it("tiret = séparateur", () => {
    expect(norms("peut-être dit-il")).toEqual(["peut", "etre", "dit", "il"]);
  });

  it("chiffres : des mots", () => {
    expect(norms("En 2024, 3 200 euros")).toEqual(["en", "2024", "3", "200", "euros"]);
  });

  it("emoji et symboles : pas des mots ; positions UTF-16 après paires de substituts", () => {
    const text = "😀 bonjour 🎉🎉 monde €";
    const tokens = tokenize(text);
    expect(tokens.map((t) => t.norm)).toEqual(["bonjour", "monde"]);
    expect(tokens[0].start).toBe(3);
    expect(text.slice(tokens[0].start, tokens[0].end)).toBe("bonjour");
    expect(text.slice(tokens[1].start, tokens[1].end)).toBe("monde");
  });

  it("espaces insécables et retours à la ligne comme séparateurs", () => {
    expect(norms("a b c\nd\te")).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("tokens triés par start, non chevauchants", () => {
    const tokens = tokenize("Voici « un test » d’une phrase, avec 😀 des emoji.");
    for (let i = 1; i < tokens.length; i++) expect(tokens[i].start).toBeGreaterThanOrEqual(tokens[i - 1].end);
  });
});

describe("tokenize — citations « »", () => {
  const quoted = (text: string) => tokenize(text).map((t) => `${t.norm}:${t.quoted ? "q" : "n"}`);

  it("mots entre « et » marqués cités, les autres non", () => {
    expect(quoted("avant « dans la citation » après")).toEqual(["avant:n", "dans:q", "la:q", "citation:q", "apres:n"]);
  });

  it("espaces insécables autour des guillemets", () => {
    expect(quoted("avant « cité » après")).toEqual(["avant:n", "cite:q", "apres:n"]);
  });

  it("guillemets collés aux mots", () => {
    expect(quoted("avant «cité» après")).toEqual(["avant:n", "cite:q", "apres:n"]);
  });

  it("citations imbriquées : compteur de profondeur", () => {
    expect(quoted("a « b « c » d » e")).toEqual(["a:n", "b:q", "c:q", "d:q", "e:n"]);
  });

  it("deux citations successives", () => {
    expect(quoted("a « b » c « d » e")).toEqual(["a:n", "b:q", "c:n", "d:q", "e:n"]);
  });

  it("« non fermé » : rien n'est cité", () => {
    expect(quoted("a « b c d")).toEqual(["a:n", "b:n", "c:n", "d:n"]);
  });

  it("» sans ouverture : ignoré", () => {
    expect(quoted("a b » c d")).toEqual(["a:n", "b:n", "c:n", "d:n"]);
  });

  it("citation vide", () => {
    expect(quoted("a «» b")).toEqual(["a:n", "b:n"]);
  });

  it("les guillemets droits et anglais ne comptent pas comme citation", () => {
    expect(quoted('a "b c" d “e” f').every((x) => x.endsWith(":n"))).toBe(true);
  });

  it("positions inchangées par les citations", () => {
    const text = "x « y z » w";
    expect(sliced(text)).toEqual(["x", "y", "z", "w"]);
  });
});
