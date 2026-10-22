import { describe, expect, it } from "vitest";
import { languageChoices, locationChoices, validateSearchInput } from "./search-bar-logic";

describe("validateSearchInput", () => {
  it("normalise le mot-clé", () => {
    const r = validateSearchInput({ query: "  Chaussures   ROUGES ", locationCode: 2250, languageCode: "FR" });
    expect(r).toEqual({ ok: true, params: { query: "chaussures rouges", locationCode: 2250, languageCode: "fr" } });
  });
  it("refuse un mot-clé vide avec un message français", () => {
    const r = validateSearchInput({ query: "   ", locationCode: 2250, languageCode: "fr" });
    expect(r).toEqual({ ok: false, error: "Indiquez un mot-clé." });
  });
  it("refuse un mot-clé trop long", () => {
    expect(validateSearchInput({ query: "a".repeat(101), locationCode: 2250, languageCode: "fr" }).ok).toBe(false);
  });
  it("refuse une langue invalide", () => {
    expect(validateSearchInput({ query: "x", locationCode: 2250, languageCode: "français" }).ok).toBe(false);
  });
});

describe("choix", () => {
  it("ajoute un pays inconnu en tête", () => {
    expect(locationChoices(99999)[0].code).toBe(99999);
    expect(locationChoices(2250).filter((o) => o.code === 2250)).toHaveLength(1);
  });
  it("ajoute une langue inconnue en tête", () => {
    expect(languageChoices("pt")[0].code).toBe("pt");
    expect(languageChoices("fr").filter((o) => o.code === "fr")).toHaveLength(1);
  });
});
