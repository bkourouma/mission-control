import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { gscImportSchema, keywordAddSchema, keywordPatchSchema, mergeTags, normalizePage, normalizeTags } from "@/lib/seo/site-keywords";

describe("normalizeTags", () => {
  it("minuscules, rognées, sans doublon ni vide", () => {
    expect(normalizeTags(["  SEO ", "seo", "", "Blog  Actu", 3, null])).toEqual(["seo", "blog actu"]);
  });
  it("40 caractères et 20 étiquettes au plus", () => {
    expect(normalizeTags(["a".repeat(60)])[0]).toHaveLength(40);
    expect(normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(20);
  });
  it("fusionne sans doublon", () => {
    expect(mergeTags(["a", "b"], ["B", "c"])).toEqual(["a", "b", "c"]);
  });
});

describe("normalizePage", () => {
  it("accepte chemin et URL http(s), vide = null", () => {
    expect(normalizePage(" /blog/a ")).toBe("/blog/a");
    expect(normalizePage("https://exemple.com/a")).toBe("https://exemple.com/a");
    expect(normalizePage("")).toBeNull();
    expect(normalizePage(null)).toBeNull();
  });
  it("refuse le reste et plus de 500 caractères", () => {
    for (const bad of ["blog", "ftp://x.com", "//x.com", "javascript:alert(1)", "/a b", `/${"a".repeat(500)}`]) {
      expect(() => normalizePage(bad), bad).toThrow(HttpError);
    }
  });
});

describe("schémas", () => {
  it("ajout unitaire ou en masse", () => {
    expect(keywordAddSchema.safeParse({ query: "x" }).success).toBe(true);
    expect(keywordAddSchema.safeParse({ items: [{ query: "x" }] }).success).toBe(true);
    expect(keywordAddSchema.safeParse({ items: [] }).success).toBe(false);
    expect(keywordAddSchema.safeParse({}).success).toBe(false);
  });
  it("ajout : messages d'erreur en français (jamais « Invalid input »)", () => {
    const message = (body: unknown) => {
      const r = keywordAddSchema.safeParse(body);
      return r.success ? null : r.error.issues[0].message;
    };
    expect(message({})).toBe("Indiquez un mot-clé (« query ») ou une liste de mots-clés (« items »).");
    expect(message("texte")).toBe("Indiquez un mot-clé (« query ») ou une liste de mots-clés (« items »).");
    expect(message({ items: [] })).toBe("Aucun mot-clé fourni.");
    expect(message({ query: 5 })).toBe("Le mot-clé est obligatoire.");
  });
  it("modification : au moins un champ", () => {
    expect(keywordPatchSchema.safeParse({}).success).toBe(false);
    expect(keywordPatchSchema.safeParse({ page: null }).success).toBe(true);
    expect(keywordPatchSchema.safeParse({ status: "BIDON" }).success).toBe(false);
  });
  it("import Search Console", () => {
    expect(gscImportSchema.safeParse({}).success).toBe(true);
    expect(gscImportSchema.safeParse({ limit: 501 }).success).toBe(false);
    expect(gscImportSchema.safeParse({ days: 0 }).success).toBe(false);
  });
});
