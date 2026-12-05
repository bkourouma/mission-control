import { describe, expect, it } from "vitest";
import { wordpressConnectionInputSchema, wordpressPublishRequestSchema, wordpressTestInputSchema } from "./schemas";
import { WP_LIMITS } from "./types";

describe("wordpressConnectionInputSchema", () => {
  it("accepte une adresse seule", () => {
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: " https://x.fr " }).data).toEqual({ siteUrl: "https://x.fr" });
  });
  it("accepte identifiants complets et catégorie par défaut (ou null)", () => {
    const r = wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", username: " a ", appPassword: " b c ", defaultCategoryId: 3 });
    expect(r.success && r.data.username).toBe("a");
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", defaultCategoryId: null }).success).toBe(true);
  });
  it("refuse une adresse vide, trop longue ou absente", () => {
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "  " }).success).toBe(false);
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "a".repeat(WP_LIMITS.siteUrlMax + 1) }).success).toBe(false);
    expect(wordpressConnectionInputSchema.safeParse({}).success).toBe(false);
  });
  it("refuse un seul des deux identifiants", () => {
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", username: "a" }).success).toBe(false);
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", appPassword: "a" }).success).toBe(false);
  });
  it("refuse les identifiants vides ou trop longs", () => {
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", username: " ", appPassword: "b" }).success).toBe(false);
    expect(
      wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", username: "a", appPassword: "b".repeat(WP_LIMITS.appPasswordMax + 1) }).success,
    ).toBe(false);
  });
  it("refuse une catégorie invalide et les champs inconnus", () => {
    for (const bad of [0, -1, 1.5, NaN, "3"]) {
      expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", defaultCategoryId: bad }).success).toBe(false);
    }
    expect(wordpressConnectionInputSchema.safeParse({ siteUrl: "https://x.fr", admin: true }).success).toBe(false);
  });
  it("donne des messages en français", () => {
    const r = wordpressConnectionInputSchema.safeParse({ siteUrl: "" });
    expect(!r.success && r.error.issues[0].message).toBe("L'adresse du site est obligatoire.");
  });
});

describe("wordpressTestInputSchema", () => {
  it("accepte vide ou complet", () => {
    expect(wordpressTestInputSchema.safeParse({}).success).toBe(true);
    expect(wordpressTestInputSchema.safeParse({ siteUrl: "https://x.fr", username: "a", appPassword: "b" }).success).toBe(true);
  });
  it("refuse partiel, vides et inconnus", () => {
    expect(wordpressTestInputSchema.safeParse({ siteUrl: "https://x.fr" }).success).toBe(false);
    expect(wordpressTestInputSchema.safeParse({ siteUrl: "https://x.fr", username: "a", appPassword: " " }).success).toBe(false);
    expect(wordpressTestInputSchema.safeParse({ x: 1 }).success).toBe(false);
  });
});

describe("wordpressPublishRequestSchema", () => {
  const ok = { categoryIds: [1], tagIds: [2], newTags: [] };
  it("applique les défauts", () => {
    const r = wordpressPublishRequestSchema.safeParse(ok);
    expect(r.success && r.data.excerpt).toBe("");
  });
  it("refuse identifiants négatifs, nuls, décimaux, NaN", () => {
    for (const bad of [-1, 0, 1.2, NaN]) {
      expect(wordpressPublishRequestSchema.safeParse({ ...ok, categoryIds: [bad] }).success).toBe(false);
      expect(wordpressPublishRequestSchema.safeParse({ ...ok, tagIds: [bad] }).success).toBe(false);
    }
  });
  it("plafonne catégories et étiquettes", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, categoryIds: many(WP_LIMITS.categoriesMax + 1) }).success).toBe(false);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, tagIds: many(WP_LIMITS.tagsMax + 1) }).success).toBe(false);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, tagIds: many(WP_LIMITS.tagsMax) }).success).toBe(true);
  });
  it("nettoie et dédoublonne les nouvelles étiquettes sans tenir compte de la casse", () => {
    const r = wordpressPublishRequestSchema.safeParse({ ...ok, newTags: [" SEO ", "seo", "Blog"] });
    expect(r.success && r.data.newTags).toEqual(["SEO", "Blog"]);
  });
  it("refuse étiquette vide, trop longue, ou plus de 10", () => {
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, newTags: [" "] }).success).toBe(false);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, newTags: ["a".repeat(WP_LIMITS.newTagNameMax + 1)] }).success).toBe(false);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, newTags: Array.from({ length: 11 }, (_, i) => `t${i}`) }).success).toBe(false);
  });
  it("borne l'extrait, accepte createNew booléen, refuse l'inconnu", () => {
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, excerpt: "a".repeat(WP_LIMITS.excerptMax + 1) }).success).toBe(false);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, createNew: true }).success).toBe(true);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, createNew: "oui" }).success).toBe(false);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, status: "publish" }).success).toBe(false);
  });
});

describe("includeStructuredData", () => {
  const ok = { categoryIds: [], tagIds: [], newTags: [] };
  it("est faux par défaut, accepte un booléen, refuse le reste", () => {
    const d = wordpressPublishRequestSchema.safeParse(ok);
    expect(d.success && d.data.includeStructuredData).toBe(false);
    const t = wordpressPublishRequestSchema.safeParse({ ...ok, includeStructuredData: true });
    expect(t.success && t.data.includeStructuredData).toBe(true);
    expect(wordpressPublishRequestSchema.safeParse({ ...ok, includeStructuredData: "oui" }).success).toBe(false);
  });
});
