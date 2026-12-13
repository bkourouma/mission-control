import { describe, expect, it } from "vitest";
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import type { ChatEtatDto } from "./chat-types";
import { LIBELLES } from "./chat-libelles";
import { actionTouche, blocageSaisie, hauteurSaisie, messageBlocage, peutEnvoyer, texteExemple } from "./saisie-logic";

const etat = (over: Partial<ChatEtatDto> = {}): ChatEtatDto => ({ configure: true, modele: "m", depenseMoisUsd: 1, plafondUsd: 10, plafondAtteint: false, ...over });

describe("blocageSaisie", () => {
  it("aucun blocage", () => {
    expect(blocageSaisie({ raisonFil: null, conversationId: "c1", etat: etat() })).toBeNull();
  });
  it("état de budget inconnu : ne bloque pas", () => {
    expect(blocageSaisie({ raisonFil: null, conversationId: "c1" })).toBeNull();
  });
  it("flux et confirmation", () => {
    expect(blocageSaisie({ raisonFil: "flux", conversationId: "c1" })).toBe("flux");
    expect(blocageSaisie({ raisonFil: "confirmation", conversationId: "c1" })).toBe("confirmation");
  });
  it("priorités", () => {
    expect(blocageSaisie({ raisonFil: "flux", conversationId: null, etat: etat({ configure: false }) })).toBe("sans_conversation");
    expect(blocageSaisie({ raisonFil: "flux", conversationId: "c", etat: etat({ configure: false, plafondAtteint: true }) })).toBe("non_configure");
    expect(blocageSaisie({ raisonFil: "confirmation", conversationId: "c", etat: etat({ plafondAtteint: true }) })).toBe("plafond");
    expect(blocageSaisie({ raisonFil: "flux", conversationId: "c", etat: etat() })).toBe("flux");
  });
});

describe("messageBlocage", () => {
  it("textes", () => {
    expect(messageBlocage(null)).toBeNull();
    expect(messageBlocage("flux")).toBe(LIBELLES.saisieBloqueFlux);
    expect(messageBlocage("confirmation")).toBe(LIBELLES.saisieBloqueConfirmation);
    expect(messageBlocage("sans_conversation")).toBe(LIBELLES.saisieSansConversation);
    expect(messageBlocage("non_configure")).toBe(LIBELLES.saisieNonConfigure);
    expect(messageBlocage("plafond")).toBe(LIBELLES.saisiePlafondAtteint);
  });
});

describe("peutEnvoyer", () => {
  const max = CHAT_LIMITS.userMessageMaxChars;
  it("règles", () => {
    expect(peutEnvoyer("bonjour", null)).toBe(true);
    expect(peutEnvoyer("   \n ", null)).toBe(false);
    expect(peutEnvoyer("", null)).toBe(false);
    expect(peutEnvoyer("bonjour", "flux")).toBe(false);
    expect(peutEnvoyer("a".repeat(max), null)).toBe(true);
    expect(peutEnvoyer("a".repeat(max + 1), null)).toBe(false);
    expect(max).toBe(8000);
  });
});

describe("actionTouche", () => {
  const base = { key: "Enter", shiftKey: false, isComposing: false, valeur: "salut", blocage: null } as const;
  it("Entrée envoie", () => expect(actionTouche(base)).toBe("envoyer"));
  it("Maj+Entrée : saut de ligne natif", () => expect(actionTouche({ ...base, shiftKey: true })).toBe("rien"));
  it("jamais pendant une composition", () => expect(actionTouche({ ...base, isComposing: true })).toBe("rien"));
  it("autre touche", () => expect(actionTouche({ ...base, key: "a" })).toBe("rien"));
  it("message vide, bloqué ou trop long", () => {
    expect(actionTouche({ ...base, valeur: "  " })).toBe("rien");
    expect(actionTouche({ ...base, blocage: "plafond" })).toBe("rien");
    expect(actionTouche({ ...base, valeur: "a".repeat(8001) })).toBe("rien");
  });
});

describe("hauteurSaisie et texteExemple", () => {
  it("borne la hauteur", () => {
    expect(hauteurSaisie(10, 44, 208)).toBe(44);
    expect(hauteurSaisie(100, 44, 208)).toBe(100);
    expect(hauteurSaisie(900, 44, 208)).toBe(208);
    expect(hauteurSaisie(Number.NaN, 44, 208)).toBe(44);
  });
  it("exemple inchangé (espace finale conservée)", () => {
    expect(texteExemple("Crée une tâche pour ")).toBe("Crée une tâche pour ");
  });
});
