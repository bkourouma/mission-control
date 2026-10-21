import { describe, expect, it } from "vitest";
import { MAX_KEYWORDS_PER_SITE, MAX_QUERY_LENGTH, detectDelimiter, normalizeQuery, normalizeTags, parseKeywordFile } from "./rank-keywords-import";

describe("normalizeQuery / normalizeTags", () => {
  it("minuscules et espaces repliés", () => {
    expect(normalizeQuery("  Chaussures  ROUGES \t homme ")).toBe("chaussures rouges homme");
  });
  it("étiquettes : séparateurs, doublons, vides", () => {
    expect(normalizeTags("Blog| guide ,blog;; ")).toEqual(["blog", "guide"]);
  });
});

describe("detectDelimiter", () => {
  it("détecte ; , et tabulation", () => {
    expect(detectDelimiter("mot-clé;étiquettes;page")).toBe(";");
    expect(detectDelimiter("keyword,tags,page")).toBe(",");
    expect(detectDelimiter("keyword\ttags\tpage")).toBe("\t");
  });
  it("ignore les séparateurs entre guillemets", () => {
    expect(detectDelimiter('"a, b"')).toBeNull();
  });
  it("aucun séparateur : null", () => {
    expect(detectDelimiter("seul")).toBeNull();
  });
});

describe("parseKeywordFile : CSV", () => {
  it("lit un en-tête français avec point-virgule, BOM et CRLF", () => {
    const text = "﻿Mot-clé;Étiquettes;Page\r\nChaussures Rouges;blog|promo;/chaussures\r\nsac;;https://exemple.com/sac\r\n";
    const r = parseKeywordFile(text);
    expect(r.hasHeader).toBe(true);
    expect(r.delimiter).toBe(";");
    expect(r.valid).toEqual([
      { query: "chaussures rouges", tags: ["blog", "promo"], page: "/chaussures" },
      { query: "sac", tags: [], page: "https://exemple.com/sac" },
    ]);
    expect(r.skipped).toEqual([]);
    expect(r.summary).toBe("2 valides, aucun ignoré");
  });

  it("colonnes dans un autre ordre selon l'en-tête anglais", () => {
    const r = parseKeywordFile("url,tags,keyword\n/a,x,Mot Un\n");
    expect(r.valid).toEqual([{ query: "mot un", tags: ["x"], page: "/a" }]);
  });

  it("sans en-tête : mot-clé, étiquettes, page", () => {
    const r = parseKeywordFile("alpha,t1,/p\nbeta\n");
    expect(r.hasHeader).toBe(false);
    expect(r.valid).toEqual([
      { query: "alpha", tags: ["t1"], page: "/p" },
      { query: "beta", tags: [], page: null },
    ]);
  });

  it("guillemets : séparateur dans la cellule et guillemet doublé", () => {
    const r = parseKeywordFile('keyword,tags\n"a, b",x\n"dit ""oui""",y\n');
    expect(r.valid.map((v) => v.query)).toEqual(["a, b", 'dit "oui"']);
  });

  it("tabulation", () => {
    const r = parseKeywordFile("requête\tétiquettes\nun\ta\ndeux\tb\n");
    expect(r.valid.map((v) => v.query)).toEqual(["un", "deux"]);
  });

  it("ignore les lignes vides sans les compter", () => {
    const r = parseKeywordFile("keyword\n\n  \nun\n\n");
    expect(r.valid).toHaveLength(1);
    expect(r.skipped).toHaveLength(0);
  });

  it("mot-clé vide avec une autre cellule : ignoré avec sa ligne", () => {
    const r = parseKeywordFile("keyword;tags\n;blog\nok;x\n");
    expect(r.skipped).toEqual([{ line: 2, query: "", reason: "empty" }]);
    expect(r.valid).toHaveLength(1);
  });

  it("page invalide : ligne ignorée", () => {
    const r = parseKeywordFile("keyword;page\nun;javascript:alert(1)\ndeux;/ok\n");
    expect(r.skipped.map((s) => s.reason)).toEqual(["invalid-page"]);
    expect(r.valid.map((v) => v.query)).toEqual(["deux"]);
  });
});

describe("parseKeywordFile : TXT", () => {
  it("un mot-clé par ligne, la virgule fait partie du mot-clé", () => {
    const r = parseKeywordFile("Un mot, deux\nAutre\n", { fileName: "liste.txt" });
    expect(r.delimiter).toBeNull();
    expect(r.valid.map((v) => v.query)).toEqual(["un mot, deux", "autre"]);
  });
  it("format forcé", () => {
    const r = parseKeywordFile("a;b\n", { format: "txt" });
    expect(r.valid.map((v) => v.query)).toEqual(["a;b"]);
  });
  it("un fichier sans séparateur se lit aussi ligne par ligne", () => {
    const r = parseKeywordFile("un\ndeux\n");
    expect(r.valid.map((v) => v.query)).toEqual(["un", "deux"]);
  });
});

describe("parseKeywordFile : doublons, longueur, plafond", () => {
  it("doublons après normalisation", () => {
    const r = parseKeywordFile("Sac  Rouge\nsac rouge\nSAC ROUGE\nautre\n", { format: "txt" });
    expect(r.valid.map((v) => v.query)).toEqual(["sac rouge", "autre"]);
    expect(r.skipped.map((s) => [s.line, s.reason])).toEqual([
      [2, "duplicate"],
      [3, "duplicate"],
    ]);
    expect(r.summary).toBe("2 valides, 2 ignorés (doublon dans le fichier : 2)");
  });

  it("déjà suivi", () => {
    const r = parseKeywordFile("Un\ndeux\n", { format: "txt", existingQueries: ["UN"] });
    expect(r.valid.map((v) => v.query)).toEqual(["deux"]);
    expect(r.skipped[0].reason).toBe("already-tracked");
  });

  it("requête trop longue : ignorée, pas tronquée", () => {
    const long = "a".repeat(MAX_QUERY_LENGTH + 1);
    const ok = "b".repeat(MAX_QUERY_LENGTH);
    const r = parseKeywordFile(`${long}\n${ok}\n`, { format: "txt" });
    expect(r.valid.map((v) => v.query)).toEqual([ok]);
    expect(r.skipped[0].reason).toBe("too-long");
  });

  it("plafond de 500 compté avec les mots-clés déjà suivis", () => {
    const lines = Array.from({ length: 10 }, (_, i) => `mot ${i}`).join("\n");
    const r = parseKeywordFile(lines, { format: "txt", trackedCount: MAX_KEYWORDS_PER_SITE - 3 });
    expect(r.valid).toHaveLength(3);
    expect(r.skipped).toHaveLength(7);
    expect(r.skipped.every((s) => s.reason === "over-cap")).toBe(true);
    expect(r.remaining).toBe(0);
  });

  it("plafond déjà atteint : rien de valide", () => {
    const r = parseKeywordFile("un\n", { format: "txt", trackedCount: 500 });
    expect(r.valid).toHaveLength(0);
    expect(r.skipped[0].reason).toBe("over-cap");
  });

  it("rapport au singulier", () => {
    const r = parseKeywordFile("un\n\n", { format: "txt", existingQueries: ["un"] });
    expect(r.summary).toBe("0 valide, 1 ignoré (déjà suivi : 1)");
  });
});
