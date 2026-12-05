import { describe, expect, it } from "vitest";
import { slugify, SLUG_SUGGESTED_MAX, validateSlug } from "./slug";
import { SLUG_PATTERN } from "./types";

describe("slugify", () => {
  it("retire accents, ligatures et ponctuation", () => {
    expect(slugify("Œuvres éphémères : où ça coûte cher ?")).toBe("oeuvres-ephemeres-coute-cher");
    expect(slugify("Cœur, façade & Æsthétique")).toBe("coeur-facade-aesthetique");
  });

  it("traite les apostrophes droites et typographiques", () => {
    expect(slugify("Choisir l'assurance auto")).toBe("choisir-assurance-auto");
    expect(slugify("Choisir l’assurance de l’emprunteur")).toBe("choisir-assurance-emprunteur");
  });

  it("conserve les chiffres", () => {
    expect(slugify("10 conseils pour gagner 2025")).toBe("10-conseils-gagner-2025");
  });

  it("retire les mots vides", () => {
    expect(slugify("Les clés de la réussite pour un site")).toBe("cles-reussite-site");
  });

  it("garde les mots si tout est mot vide", () => {
    expect(slugify("Le et la")).toBe("le-et-la");
  });

  it("renvoie une chaîne vide pour un titre vide ou sans lettre", () => {
    expect(slugify("")).toBe("");
    expect(slugify("   ")).toBe("");
    expect(slugify("?!…")).toBe("");
  });

  it("coupe sur un mot entier à 75 caractères", () => {
    const title = Array.from({ length: 30 }, (_, i) => `immobilier${i}`).join(" ");
    const slug = slugify(title);
    expect(slug.length).toBeLessThanOrEqual(SLUG_SUGGESTED_MAX);
    expect(slug.endsWith("-")).toBe(false);
    expect(slug.split("-").every((w) => /^immobilier\d+$/.test(w))).toBe(true);
  });

  it("coupe net un premier mot trop long", () => {
    expect(slugify("a".repeat(200).replace(/a/g, "z"))).toHaveLength(SLUG_SUGGESTED_MAX);
  });

  it("respecte toujours SLUG_PATTERN", () => {
    for (const t of ["Prix --- TTC", "  Été 2025 / bilan ", "C'est l'été !"]) {
      const s = slugify(t);
      expect(s === "" || SLUG_PATTERN.test(s)).toBe(true);
    }
  });
});

describe("validateSlug", () => {
  it("accepte un slug valide et le vide", () => {
    expect(validateSlug("assurance-auto-2025")).toBeNull();
    expect(validateSlug("")).toBeNull();
    expect(validateSlug(null)).toBeNull();
    expect(validateSlug(undefined)).toBeNull();
  });

  it.each([
    ["Assurance", "minuscules"],
    ["assurance auto", "espace"],
    ["a/b", "barre oblique"],
    ["été", "accent"],
    ["-abc", "tiret"],
    ["abc-", "tiret"],
    ["a--b", "deux tirets"],
    ["a_b", "minuscules"],
  ])("refuse %j", (value, fragment) => {
    const message = validateSlug(value);
    expect(message).not.toBeNull();
    expect(message).toContain(fragment);
  });

  it("refuse un slug trop long", () => {
    expect(validateSlug("a".repeat(201))).toContain("200");
  });
});
