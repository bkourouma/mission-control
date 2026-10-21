import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { buildTrackKeywordBody, TRACK_UNAVAILABLE_MESSAGE, trackKeywordErrorMessage } from "./track-keyword";

describe("buildTrackKeywordBody", () => {
  it("construit { query } avec espaces normalisés", () => {
    expect(buildTrackKeywordBody("  agence   seo  paris ")).toEqual({ query: "agence seo paris" });
  });
});

describe("trackKeywordErrorMessage", () => {
  it("404 et 405 : route pas encore disponible", () => {
    expect(trackKeywordErrorMessage(new ApiError(404, "Not found"))).toBe(TRACK_UNAVAILABLE_MESSAGE);
    expect(trackKeywordErrorMessage(new ApiError(405, "x"))).toBe(TRACK_UNAVAILABLE_MESSAGE);
  });
  it("autres erreurs : message du serveur", () => {
    expect(trackKeywordErrorMessage(new ApiError(400, "Limite de mots-clés atteinte."))).toBe("Limite de mots-clés atteinte.");
  });
  it("erreur inconnue : message générique", () => {
    expect(trackKeywordErrorMessage("boom")).toBe("Le mot-clé n'a pas pu être ajouté au suivi.");
  });
});
