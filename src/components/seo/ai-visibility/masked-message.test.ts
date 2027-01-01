import { afterEach, describe, expect, it, vi } from "vitest";
import * as M from "@/components/seo/writing/server-messages.fixtures";
import { GENERIC_MESSAGE, plainMessage, questionWording, statusMessage } from "./masked-message";

afterEach(() => vi.restoreAllMocks());

describe("plainMessage", () => {
  it("laisse passer un message clair (et vide → null), sans rien écrire dans la console", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(plainMessage("Le plafond mensuel d'IA est atteint.")).toBe("Le plafond mensuel d'IA est atteint.");
    expect(plainMessage(null)).toBeNull();
    expect(plainMessage("")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ["L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur.", "pas encore activée"],
    ["La clé OpenRouter est refusée : le relevé est interrompu.", "est refusée"],
    ["Le crédit OpenRouter est épuisé : le relevé est interrompu.", "crédit"],
    ["Le fournisseur d'IA (OpenRouter) est injoignable.", "momentanément indisponible"],
    ["Les identifiants ne sont pas renseignés : ajoutez DATAFORSEO_LOGIN dans le fichier .env.", "Un réglage manque"],
  ])("dit la vraie nature du problème sans détail technique : %s", (message, expected) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const shown = plainMessage(message)!;
    expect(shown).toContain(expected);
    expect(shown).not.toMatch(/OpenRouter|OPENROUTER|DATAFORSEO|\.env/);
  });

  it.each([
    ["pas encore activée", M.NOT_CONFIGURED],
    ["Un réglage manque", M.NOT_CONFIGURED_OTHER],
    ["La connexion au service d'intelligence artificielle est refusée", M.REFUSED_AI],
    ["La connexion à un service utilisé par l'application est refusée", M.REFUSED_OTHER],
    ["Le quota ou le crédit du service d'intelligence artificielle est épuisé", M.CREDIT_AI],
  ])("messages réels du serveur → « %s »", (expected, messages) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const message of messages) {
      expect(plainMessage(message), message).toContain(expected);
      expect(plainMessage(message)).not.toMatch(M.FORBIDDEN_ON_SCREEN);
    }
  });

  it("panne passagère : jamais « pas activée » ni « refusée »", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const message of M.OUTAGE) {
      expect(plainMessage(message), message).toMatch(/indisponible|réessayez|injoignable/i);
      expect(plainMessage(message)).not.toMatch(/pas encore activée|réglage manque|refusée/);
      expect(plainMessage(message)).not.toMatch(M.FORBIDDEN_ON_SCREEN);
    }
  });

  it("erreur de requête inconnue ou message inattendu : message générique, original dans la console", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const message of [...M.UNKNOWN_REQUEST, ...M.UNEXPECTED]) {
      expect(plainMessage(message), message).toBe(GENERIC_MESSAGE);
      expect(warn.mock.calls.flat()).toContain(message);
    }
    expect(GENERIC_MESSAGE).toBe("Une erreur est survenue. Réessayez dans un instant.");
  });

  it("garde l'original dans la console, une seule fois", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const message = "Variable SECRET_UNIQUE_TEST absente";
    plainMessage(message);
    plainMessage(message);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toContain(message);
  });
});

describe("vocabulaire et statuts", () => {
  it("remplace « invite » par « question » en gardant les accords", () => {
    expect(questionWording("Cette invite existe déjà.")).toBe("Cette question existe déjà.");
    expect(questionWording("Supprimez l'invite.")).toBe("Supprimez la question.");
    expect(questionWording("Texte d'invite trop long.")).toBe("Texte de question trop long.");
    expect(questionWording("Invites inactives")).toBe("Questions inactives");
    expect(questionWording("Vous êtes invité")).toBe("Vous êtes invité");
  });

  it("statut sans message exploitable", () => {
    expect(statusMessage(401, "x")).toContain("session");
    expect(statusMessage(429, "x")).toContain("quota");
    expect(statusMessage(500, "panne")).toBe("panne");
  });
});
