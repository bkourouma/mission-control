import { describe, expect, it } from "vitest";
import { assessRewrite, buildNote, cleanRewrite, isStillCopied, keywordKept, lengthRatioOk } from "./check";

const ORIGINAL = "le logiciel de gestion immobilière permet aux syndics de suivre chaque dossier en temps réel";
const words = (n: number) => Array.from({ length: n }, (_, i) => `mot${i}`).join(" ");

describe("isStillCopied", () => {
  const base = { original: ORIGINAL, excerpt: ORIGINAL, sourceLabel: "Concurrent" };

  it("détecte une reprise d'au moins 8 mots de la source", () => {
    expect(isStillCopied({ ...base, rewritten: "Le logiciel de gestion immobilière permet aux syndics de suivre chaque dossier en direct" })).toBe(true);
  });

  it("détecte une reprise du passage original (autre source)", () => {
    expect(
      isStillCopied({ rewritten: ORIGINAL, original: ORIGINAL, excerpt: "Un tout autre extrait sans rapport avec le sujet traité ici aujourd'hui", sourceLabel: "S" }),
    ).toBe(true);
  });

  it("accepte une vraie reformulation", () => {
    expect(
      isStillCopied({ ...base, rewritten: "Grâce à cet outil de gestion immobilière, les syndics suivent leurs dossiers instantanément, du premier jour jusqu'à la clôture." }),
    ).toBe(false);
  });
});

describe("lengthRatioOk", () => {
  it("accepte plus ou moins 30 % et refuse au-delà", () => {
    expect(lengthRatioOk(words(10), words(13))).toBe(true);
    expect(lengthRatioOk(words(10), words(7))).toBe(true);
    expect(lengthRatioOk(words(10), words(14))).toBe(false);
    expect(lengthRatioOk(words(10), words(6))).toBe(false);
  });
  it("un original sans mot est toujours ok", () => {
    expect(lengthRatioOk("", words(5))).toBe(true);
  });
});

describe("keywordKept", () => {
  it("compare sans casse ni accents", () => {
    expect(keywordKept("Gestion Immobilière", "la gestion immobiliere", "Une GESTION IMMOBILIÈRE simple")).toBe(true);
  });
  it("faux si le mot-clé disparaît", () => {
    expect(keywordKept("gestion immobilière", "la gestion immobilière", "Un outil pour les syndics")).toBe(false);
  });
  it("sans objet si l'original ne contient pas le mot-clé ou si le mot-clé est vide", () => {
    expect(keywordKept("gestion immobilière", "un texte quelconque", "autre chose")).toBe(true);
    expect(keywordKept("  ", "un texte", "autre")).toBe(true);
  });
});

describe("cleanRewrite", () => {
  it("retire balises, espaces multiples et retours à la ligne", () => {
    expect(cleanRewrite("  <p>Bonjour\n\n  le   monde</p> ")).toBe("Bonjour le monde");
  });
  it("retire des guillemets d'enrobage évidents", () => {
    expect(cleanRewrite("« Un texte propre »")).toBe("Un texte propre");
    expect(cleanRewrite('"Un texte propre"')).toBe("Un texte propre");
    expect(cleanRewrite("“Un texte propre”")).toBe("Un texte propre");
  });
  it("garde les guillemets qui ne servent pas d'enrobage", () => {
    expect(cleanRewrite("« Un » texte et « un autre »")).toBe("« Un » texte et « un autre »");
    expect(cleanRewrite('Il dit "oui" puis part')).toBe('Il dit "oui" puis part');
  });
});

describe("buildNote", () => {
  it("signale un mot-clé conservé", () => {
    expect(buildNote({ keyword: "gestion immobilière", original: ORIGINAL, rewritten: ORIGINAL.replace("logiciel", "outil") })).toBe("Le mot-clé a été conservé.");
  });
  it("signale un mot-clé perdu et une longueur hors bornes", () => {
    const note = buildNote({ keyword: "gestion immobilière", original: ORIGINAL, rewritten: "Un outil" });
    expect(note).toContain("Le mot-clé « gestion immobilière » n'apparaît plus dans cette proposition.");
    expect(note).toContain("La longueur diffère de plus de 30 % de l'original.");
  });
  it("renvoie null quand il n'y a rien à dire", () => {
    expect(buildNote({ keyword: "absent", original: ORIGINAL, rewritten: ORIGINAL })).toBeNull();
    expect(buildNote({ keyword: "", original: ORIGINAL, rewritten: ORIGINAL })).toBeNull();
  });
});

describe("assessRewrite", () => {
  const input = { original: ORIGINAL, excerpt: ORIGINAL, sourceLabel: "S", keyword: "gestion immobilière" };
  it("refuse une proposition vide", () => {
    expect(assessRewrite({ ...input, rewritten: "  " }).reasons).toHaveLength(1);
  });
  it("liste les motifs", () => {
    const r = assessRewrite({ ...input, rewritten: "Un outil" });
    expect(r.lengthOk).toBe(false);
    expect(r.keywordOk).toBe(false);
    expect(r.reasons).toHaveLength(2);
  });
});
