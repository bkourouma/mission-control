import { describe, expect, it } from "vitest";
import { invalidParamMessage, translateApiError } from "@/lib/dataforseo/errors";
import { isTechnicalText, messageNature, type MessageNature } from "./message-nature";
import * as M from "./server-messages.fixtures";

const byNature: Array<[MessageNature, string[]]> = [
  ["config", [...M.NOT_CONFIGURED, ...M.NOT_CONFIGURED_OTHER]],
  ["refused", [...M.REFUSED_AI, ...M.REFUSED_OTHER]],
  ["credit", [...M.CREDIT_AI, ...M.CREDIT_OTHER]],
  ["cap", M.CAP],
  ["quota", M.QUOTA],
  ["outage", M.OUTAGE],
  ["unknown", [...M.UNKNOWN_REQUEST, ...M.UNEXPECTED]],
];

describe("messageNature : messages réels du serveur", () => {
  it.each(byNature.flatMap(([nature, messages]) => messages.map((m) => [nature, m] as const)))("%s ← %s", (nature, message) => {
    expect(messageNature(message)).toBe(nature);
  });

  it("un paramètre ou un mot-clé refusé n'est pas une clé refusée", () => {
    for (const m of [invalidParamMessage(null), invalidParamMessage("keyword"), "Le mot-clé « vélo » est refusé.", "Adresse refusée (elle contient des identifiants) : « x »."]) {
      expect(messageNature(m)).toBe("unknown");
    }
  });
});

describe("isTechnicalText", () => {
  it.each([...M.UNKNOWN_REQUEST, ...M.UNEXPECTED, ...M.NOT_CONFIGURED, ...M.REFUSED_AI, ...M.CREDIT_AI])("masqué : %s", (message) => {
    expect(isTechnicalText(message)).toBe(true);
  });
  it.each([
    translateApiError(500).message,
    "Le plafond mensuel d'IA est atteint : le relevé est interrompu. Relevez le plafond dans Paramètres › IA, puis reprenez le relevé.",
    "La réponse de l'IA n'a pas le format attendu, même après une nouvelle tentative : réessayez dans un instant.",
    "La collecte Bing a échoué (erreur inattendue, détail dans les journaux du serveur).",
    "ERREUR : le champ est vide.",
  ])("affiché tel quel : %s", (message) => {
    expect(isTechnicalText(message)).toBe(false);
  });
});
