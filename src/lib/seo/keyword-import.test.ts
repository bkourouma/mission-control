import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { cleanCell, IMPORT_MAX_LINES, parseKeywordImport } from "@/lib/seo/keyword-import";

describe("parseKeywordImport : CSV", () => {
  it("sans en-tête : première colonne", () => {
    const r = parseKeywordImport("logiciel immobilier\nagence web abidjan\n");
    expect(r.items).toEqual([{ query: "logiciel immobilier" }, { query: "agence web abidjan" }]);
    expect(r.ignored).toEqual([]);
  });

  it("en-tête français, séparateur point-virgule, étiquettes et page", () => {
    const csv = "Mot-clé;Étiquettes;Page cible\nlogiciel immobilier;gestion|immo;/logiciel\nagence;;https://exemple.com/agence\n";
    expect(parseKeywordImport(csv).items).toEqual([
      { query: "logiciel immobilier", tags: ["gestion", "immo"], page: "/logiciel" },
      { query: "agence", page: "https://exemple.com/agence" },
    ]);
  });

  it("en-tête anglais, tabulation, colonnes dans le désordre", () => {
    const csv = "tags\turl\tkeyword\nseo\t/a\tmon mot\n";
    expect(parseKeywordImport(csv).items).toEqual([{ query: "mon mot", tags: ["seo"], page: "/a" }]);
  });

  it("virgule, guillemets, guillemets doublés et BOM, fins de ligne Windows", () => {
    const csv = '\uFEFFkeyword,groupe\r\n"chaussures, rouges",""\r\n"dit ""bonjour""","a, b"\r\n';
    const r = parseKeywordImport(csv);
    expect(r.items).toEqual([{ query: "chaussures, rouges" }, { query: 'dit "bonjour"', tags: ["a", "b"] }]);
  });

  it("ignore les lignes sans mot-clé exploitable, avec leur numéro", () => {
    const r = parseKeywordImport("keyword,tags\nok,a\n=,b\n\n  ,c\n");
    expect(r.items).toEqual([{ query: "ok", tags: ["a"] }]);
    expect(r.ignored.map((i) => i.line)).toEqual([3, 5]);
  });

  it("nettoie les cellules à formule", () => {
    expect(cleanCell('=HYPERLINK("x")')).toBe('HYPERLINK("x")');
    expect(cleanCell("+@-  texte")).toBe("texte");
    const r = parseKeywordImport("keyword\n=cmd|' /C calc'!A0\n");
    expect(r.items[0].query.startsWith("=")).toBe(false);
  });

  it("une page commençant par / est conservée", () => {
    expect(parseKeywordImport("keyword,page\nmot,/chemin\n").items[0].page).toBe("/chemin");
  });
});

describe("parseKeywordImport : TXT et limites", () => {
  it("un mot-clé par ligne (le fichier .txt n'est pas lu comme un CSV)", () => {
    const r = parseKeywordImport("un, deux\n\ntrois\r\n", "liste.TXT");
    expect(r.items).toEqual([{ query: "un, deux" }, { query: "trois" }]);
  });

  it("refuse plus de 5 000 lignes (CSV et TXT)", () => {
    const many = Array.from({ length: IMPORT_MAX_LINES + 1 }, (_, i) => `mot ${i}`).join("\n");
    expect(() => parseKeywordImport(many)).toThrow(HttpError);
    expect(() => parseKeywordImport(many, "a.txt")).toThrow(/5000 lignes/);
    const ok = Array.from({ length: IMPORT_MAX_LINES }, (_, i) => `mot ${i}`).join("\n");
    expect(parseKeywordImport(ok).items).toHaveLength(IMPORT_MAX_LINES);
  });

  it("refuse plus de 1 Mo", () => {
    try {
      parseKeywordImport("a".repeat(1_048_577));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(HttpError);
      expect((e as HttpError).status).toBe(400);
    }
  });
});
