import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { TEXTE_RESEAU, estNonLivre, messageErreur } from "./centre-erreurs";

describe("messageErreur", () => {
  it("ApiError : message du serveur", () => {
    expect(messageErreur(new ApiError(400, "Choisissez au moins un site."), "repli")).toBe("Choisissez au moins un site.");
  });

  it("ApiError sans message : repli", () => {
    expect(messageErreur(new ApiError(500, ""), "repli")).toBe("repli");
  });

  it("TypeError (coupure réseau, « Failed to fetch ») : texte français dédié", () => {
    expect(messageErreur(new TypeError("Failed to fetch"), "repli")).toBe(TEXTE_RESEAU);
    expect(TEXTE_RESEAU).toBe("Le serveur ne répond pas. Vérifiez votre connexion.");
  });

  it("Error quelconque : repli, jamais son message", () => {
    expect(messageErreur(new Error("boom interne"), "repli")).toBe("repli");
  });

  it("valeur qui n'est pas une erreur : repli", () => {
    expect(messageErreur("texte", "repli")).toBe("repli");
    expect(messageErreur(null, "repli")).toBe("repli");
    expect(messageErreur(undefined, "repli")).toBe("repli");
  });

  it("repli par défaut en français", () => {
    expect(messageErreur(42)).toBe("Une erreur est survenue. Réessayez.");
  });
});

describe("estNonLivre", () => {
  it("vrai seulement pour un ApiError 501", () => {
    expect(estNonLivre(new ApiError(501, "x"))).toBe(true);
    expect(estNonLivre(new ApiError(500, "x"))).toBe(false);
    expect(estNonLivre(new Error("501"))).toBe(false);
    expect(estNonLivre(null)).toBe(false);
  });
});
