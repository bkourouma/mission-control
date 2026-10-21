import { describe, expect, it } from "vitest";
import { UNAVAILABLE_MESSAGE } from "@/components/seo/positions/overview/keywords-api";
import { ApiError } from "@/lib/api-client";
import { buildTrackKeywordBody, trackKeywordErrorMessage, trackOutcome, trackOutcomeMessage } from "./track-keyword";

describe("buildTrackKeywordBody", () => {
  it("construit { query } avec espaces normalisés", () => {
    expect(buildTrackKeywordBody("  agence   seo  paris ")).toEqual({ query: "agence seo paris" });
  });
});

describe("trackKeywordErrorMessage", () => {
  it("405 seulement : fonction indisponible", () => {
    expect(trackKeywordErrorMessage(new ApiError(405, "x"))).toBe(UNAVAILABLE_MESSAGE);
  });
  it("404 : message métier du serveur (pas le repli)", () => {
    expect(trackKeywordErrorMessage(new ApiError(404, "Site introuvable."))).toBe("Site introuvable.");
  });
  it("autres erreurs : message du serveur", () => {
    expect(trackKeywordErrorMessage(new ApiError(409, "Limite de 500 mots-clés suivis atteinte : écartez-en avant d'en ajouter."))).toContain("Limite de 500");
  });
  it("erreur inconnue : message générique", () => {
    expect(trackKeywordErrorMessage("boom")).toBe("L'opération a échoué. Réessayez dans un instant.");
  });
});

describe("trackOutcome", () => {
  it("ajouté, remis en suivi, déjà suivi", () => {
    expect(trackOutcome({ added: 1, alreadyTracked: 0 })).toBe("added");
    expect(trackOutcome({ added: 0, reactivated: 1 })).toBe("reactivated");
    expect(trackOutcome({ added: 0, reactivated: 0, alreadyTracked: 1 })).toBe("alreadyTracked");
  });
  it("réponse inattendue : traité comme ajouté", () => {
    expect(trackOutcome(null)).toBe("added");
    expect(trackOutcome({})).toBe("added");
  });
  it("messages", () => {
    expect(trackOutcomeMessage("seo", "added")).toBe("« seo » est maintenant suivi.");
    expect(trackOutcomeMessage("seo", "reactivated")).toBe("« seo » est remis en suivi.");
    expect(trackOutcomeMessage("seo", "alreadyTracked")).toBe("« seo » est déjà suivi.");
  });
});
