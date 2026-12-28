// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { FluxCoupeError } from "./chat-api";
import { erreurChatDepuis, erreurDepuisEvenement, estAnnulation, messageErreurSimple } from "./chat-erreurs";
import { LIBELLES } from "./chat-libelles";

const NB = "\u00a0";

describe("erreurChatDepuis", () => {
  it("402 sans plafond", () => {
    const e = erreurChatDepuis(new ApiError(402, "x", "budget"), "envoi");
    expect(e).toMatchObject({ genre: "http", status: 402, code: "budget", renvoyable: false });
    expect(e.message).toContain("Le plafond mensuel du chat est atteint");
    expect(e.message).toContain(`«${NB}Modifier le plafond${NB}»`);
  });
  it("402 avec plafond", () => {
    const e = erreurChatDepuis(new ApiError(402, "x"), "envoi", { plafondUsd: 10 });
    expect(e.message).toContain(`10${NB}$`);
    expect(e.message).toContain("ouvrez le budget du chat");
    expect(erreurChatDepuis(new ApiError(402, "x"), "envoi", { plafondUsd: 2.5 }).message).toContain(`2,50${NB}$`);
  });
  it("402 crédit du fournisseur épuisé (IA_CREDIT_EPUISE) : message du serveur, jamais « plafond atteint » (recette)", () => {
    const brut = "Le crédit OpenRouter est épuisé : rechargez votre compte sur openrouter.ai, puis réessayez.";
    const ev = erreurDepuisEvenement({ error: brut, status: 402, code: "IA_CREDIT_EPUISE" }, { plafondUsd: 5 });
    expect(ev.message).toBe(brut);
    expect(ev.renvoyable).toBe(false);
    expect(erreurChatDepuis(new ApiError(402, brut, "IA_CREDIT_EPUISE"), "envoi", { plafondUsd: 5 }).message).toBe(brut);
    expect(erreurDepuisEvenement({ error: "x", status: 402, code: "PLAFOND_ATTEINT" }, { plafondUsd: 5 }).message).toContain("plafond mensuel");
  });
  it("503 sans code connu : message générique, jamais « IA non configurée »", () => {
    expect(erreurChatDepuis(new ApiError(503, "x"), "envoi").message).toBe("Impossible d'envoyer le message. Réessayez dans un instant.");
    const gh = erreurDepuisEvenement({ error: "Aucun jeton GitHub (GITHUB_TOKEN) n'est configuré côté serveur.", status: 502, code: "ERREUR_IA" });
    expect(gh.message).toContain("GitHub");
    expect(gh.message).not.toMatch(/GITHUB_TOKEN|pas configurée/);
  });
  it("503", () => {
    const e = erreurChatDepuis(new ApiError(503, "x", "IA_NON_CONFIGUREE"), "envoi");
    expect(e.message).toBe(`L'IA du chat n'est pas configurée${NB}: l'accès au service d'IA est à régler par la personne qui installe l'application.`);
    expect(e.renvoyable).toBe(false);
  });
  it("409 selon le contexte", () => {
    const envoi = erreurChatDepuis(new ApiError(409, "x"), "envoi");
    expect(envoi.message).toBe("Une réponse est déjà en cours dans cette discussion. Attendez qu'elle se termine.");
    expect(envoi.renvoyable).toBe(false);
    expect(erreurChatDepuis(new ApiError(409, "x"), "confirmation").message).toBe("Cette demande a déjà été traitée.");
    expect(erreurChatDepuis(new ApiError(409, "x"), "refus").message).toBe("Cette demande a déjà été traitée.");
  });
  it("410", () => {
    const e = erreurChatDepuis(new ApiError(410, "x"), "confirmation");
    expect(e.message).toBe(`Le délai de confirmation est dépassé (24${NB}h)${NB}: cette demande n'est plus valable.`);
    expect(e.renvoyable).toBe(false);
  });
  it.each(["envoi", "confirmation", "refus", "conversation"] as const)("404 (%s)", (ctx) => {
    const e = erreurChatDepuis(new ApiError(404, "x"), ctx);
    expect(e.message).toBe("Cette discussion ou cette demande n'existe plus.");
    expect(e.renvoyable).toBe(false);
  });
  it("400 : message du serveur ou repli", () => {
    expect(erreurChatDepuis(new ApiError(400, "Message trop long (max 4000)"), "envoi").message).toBe("Message trop long (max 4000)");
    expect(erreurChatDepuis(new ApiError(400, "Erreur 400"), "envoi").message).toBe("Le message est vide ou trop long.");
    expect(erreurChatDepuis(new ApiError(400, "x"), "envoi").renvoyable).toBe(false);
  });
  it("401", () => {
    expect(erreurChatDepuis(new ApiError(401, "x"), "liste").message).toBe("Votre session a expiré. Reconnectez-vous.");
  });
  it("5xx : générique par contexte, renvoyable", () => {
    const e = erreurChatDepuis(new ApiError(500, "stack trace brute"), "envoi");
    expect(e.message).toBe("Impossible d'envoyer le message. Réessayez dans un instant.");
    expect(e.renvoyable).toBe(true);
    expect(e.genre).toBe("http");
    expect(erreurChatDepuis(new ApiError(502, "x"), "liste").message).toContain("conversations");
    expect(erreurChatDepuis(new ApiError(422, "x"), "envoi").renvoyable).toBe(false);
  });
  it("réseau", () => {
    const e = erreurChatDepuis(new TypeError("Failed to fetch"), "envoi");
    expect(e).toMatchObject({ genre: "http", message: "Connexion impossible. Vérifiez votre réseau, puis réessayez.", renvoyable: true });
  });
  it("coupure", () => {
    const e = erreurChatDepuis(new FluxCoupeError(), "envoi");
    expect(e).toMatchObject({ genre: "coupure", message: LIBELLES.coupure, renvoyable: true });
  });
  it("abandon et inconnu : message générique", () => {
    const e = erreurChatDepuis(new DOMException("a", "AbortError"), "envoi");
    expect(e.message).toBe("Impossible d'envoyer le message. Réessayez dans un instant.");
    expect(erreurChatDepuis("bizarre", "budget").message).toContain("budget");
  });
});

describe("renvoi réservé à l'envoi", () => {
  it.each(["confirmation", "refus", "conversation", "liste"] as const)("jamais renvoyable pour %s", (ctx) => {
    expect(erreurChatDepuis(new ApiError(500, "x"), ctx).renvoyable).toBe(false);
    expect(erreurChatDepuis(new TypeError("Failed to fetch"), ctx).renvoyable).toBe(false);
    expect(erreurChatDepuis(new FluxCoupeError(), ctx).renvoyable).toBe(false);
  });
  it("renvoyable pour l'envoi", () => {
    expect(erreurChatDepuis(new ApiError(500, "x"), "envoi").renvoyable).toBe(true);
    expect(erreurChatDepuis(new TypeError("x"), "envoi").renvoyable).toBe(true);
  });
});

describe("erreurDepuisEvenement", () => {
  it("générique", () => {
    expect(erreurDepuisEvenement({ error: "Panne", status: 500, code: "x" })).toEqual({ genre: "flux", message: "Panne", code: "x", status: 500, renvoyable: true });
  });
  it("402 et 503 non renvoyables", () => {
    const e402 = erreurDepuisEvenement({ error: "x", status: 402 }, { plafondUsd: 10 });
    expect(e402.renvoyable).toBe(false);
    expect(e402.message).toContain(`10${NB}$`);
    const e503 = erreurDepuisEvenement({ error: "x", status: 503, code: "IA_NON_CONFIGUREE" });
    expect(e503.renvoyable).toBe(false);
    expect(e503.message).toContain("personne qui installe");
    expect(e503.message).not.toContain("API_KEY");
  });
  it("402 et 503 : mêmes messages que erreurChatDepuis, code conservé", () => {
    const e402 = erreurDepuisEvenement({ error: "brut", status: 402, code: "PLAFOND" }, { plafondUsd: 2.5 });
    expect(e402.message).toBe(erreurChatDepuis(new ApiError(402, "x"), "envoi", { plafondUsd: 2.5 }).message);
    expect(e402.code).toBe("PLAFOND");
    const e503 = erreurDepuisEvenement({ error: "brut", status: 503, code: "IA_NON_CONFIGUREE" });
    expect(e503.message).toBe(erreurChatDepuis(new ApiError(503, "x", "IA_NON_CONFIGUREE"), "envoi").message);
    expect(e503.code).toBe("IA_NON_CONFIGUREE");
  });
});

describe("estAnnulation et messageErreurSimple", () => {
  it("détecte les annulations", () => {
    expect(estAnnulation(new DOMException("a", "AbortError"))).toBe(true);
    const c = new Error("c");
    c.name = "CanceledError";
    expect(estAnnulation(c)).toBe(true);
    expect(estAnnulation(new Error("x"))).toBe(false);
    expect(estAnnulation(null)).toBe(false);
  });
  it("messageErreurSimple", () => {
    expect(messageErreurSimple(new ApiError(404, "x"), "conversation")).toBe("Cette discussion ou cette demande n'existe plus.");
  });
});
