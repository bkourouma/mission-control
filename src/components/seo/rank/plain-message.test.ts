import { afterAll, describe, expect, it, vi } from "vitest";
import { DataForSeoCapReachedError, DataForSeoNotConfiguredError, translateApiError, unexpectedResponseError } from "@/lib/dataforseo/errors";
import { CITY_NOT_CONFIGURED_MESSAGE } from "@/lib/seo/keyword-location";
import { NOT_CONFIGURED_MESSAGE as COLLECT_NOT_CONFIGURED } from "@/lib/seo/rank-collect";
import { dailyStateMessage, limitEventMessage } from "@/lib/seo/rank-daily/logic";
import { NOT_CONNECTED_MESSAGE, REFUSED_ACCOUNT_MESSAGE, plainServerMessage } from "./plain-message";

const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
afterAll(() => warn.mockRestore());

const api = (status: number, apiMessage?: string) => translateApiError(status, null, apiMessage).message;
const ctx = { optionCapUsd: 5, acceptedQuoteUsd: null, priorityTag: "prioritaire", maxMonthlyUsd: 3, globalCapUsd: 50 };
const S = "Le service de relevé de positions";

describe("plainServerMessage : messages réels du serveur", () => {
  it.each<[string, string, string]>([
    ["identifiants absents (client)", new DataForSeoNotConfiguredError().message, NOT_CONNECTED_MESSAGE],
    ["identifiants absents (collecte)", COLLECT_NOT_CONFIGURED, NOT_CONNECTED_MESSAGE],
    ["identifiants refusés", api(401), REFUSED_ACCOUNT_MESSAGE],
    ["solde insuffisant", api(402), "Le solde du compte du service de relevé de positions est insuffisant : demandez à l'administrateur de le recharger."],
    ["accès refusé", api(403, "No subscription"), "Le compte du service de relevé de positions n'a pas accès à cette fonction : demandez à l'administrateur d'activer l'abonnement correspondant."],
    ["réponse inattendue", unexpectedResponseError().message, "Réponse inattendue du service de relevé de positions : le format reçu n'est pas celui attendu."],
    ["trop de requêtes", api(429), `${S} limite le nombre de requêtes : réessayez dans quelques minutes.`],
    ["ressource introuvable", api(404), `${S} ne trouve pas la ressource demandée (tâche expirée ou inconnue).`],
    ["indisponible", api(503), `${S} est momentanément indisponible : réessayez dans quelques minutes.`],
    ["erreur inconnue", api(418), `${S} a répondu une erreur inattendue : réessayez plus tard.`],
    ["moteur sans réponse", translateApiError(200, 40101).message, "Google n'a pas répondu au service de relevé de positions (erreur temporaire)."],
    ["relevé en échec", translateApiError(200, 40103).message, `${S} n'a pas réussi à exécuter ce relevé.`],
    ["paramètre refusé", translateApiError(200, 40501, "Invalid Field: 'location_code'.").message, `${S} a refusé le paramètre « location_code » (lieu) de la requête.`],
    ["paramètre refusé (sans champ)", translateApiError(200, 40501, null).message, `${S} a refusé un paramètre de la requête (mot-clé, lieu, langue ou profondeur invalide).`],
    [
      "recherche de ville indisponible",
      CITY_NOT_CONFIGURED_MESSAGE,
      "La recherche de ville n'est pas disponible : le compte du service de relevé de positions n'est pas encore relié. Demandez à l'administrateur de le relier.",
    ],
    [
      "plafond atteint",
      new DataForSeoCapReachedError({ spentUsd: 50, capUsd: 50, estimatedUsd: 1, month: "2026-12" }).message,
      "Le plafond mensuel des relevés de positions est atteint (50.00 $ dépensés sur 50.00 $ en 2026-12) : aucun relevé n'est lancé avant le mois suivant.",
    ],
    ["plafond global (quotidien)", dailyStateMessage("global_cap_reached", ctx), dailyStateMessage("global_cap_reached", ctx).replace("DataForSEO", "des relevés de positions")],
    ["quotidien non configuré", dailyStateMessage("not_configured", ctx), "Le compte du service de relevé de positions n'est pas encore relié : aucun relevé quotidien n'est lancé. Demandez à l'administrateur de le relier."],
    ["quotidien limité", limitEventMessage("global", 2, ctx), limitEventMessage("global", 2, ctx).replace("DataForSEO", "des relevés de positions")],
    [
      "bilan avec dernier échec",
      `Relevé en cours avec un échec : 1 position(s) collectée(s) sur 3. Dernier échec : ${api(402)} Nouvelle tentative automatique.`,
      "Relevé en cours avec un échec : 1 position(s) collectée(s) sur 3. Dernier échec : Le solde du compte du service de relevé de positions est insuffisant : demandez à l'administrateur de le recharger. Nouvelle tentative automatique.",
    ],
    ["en attente", "2 en attente de DataForSEO. La suite arrive.", "2 en attente du service de relevé. La suite arrive."],
    ["envoi impossible", "Mobile : Le relevé n'a pas pu être envoyé à DataForSEO.", "Mobile : Le relevé n'a pas pu être envoyé au service de relevé."],
    ["expiré", "Le relevé à la demande n'est pas revenu de DataForSEO au bout de 24 h.", "Le relevé à la demande n'est pas revenu du service de relevé au bout de 24 h."],
    ["budget insuffisant", "Plafond mensuel DataForSEO : budget restant insuffisant.", "Plafond mensuel des relevés de positions : budget restant insuffisant."],
  ])("%s", (_nom, raw, attendu) => {
    const out = plainServerMessage(raw);
    expect(out).toBe(attendu);
    expect(out).not.toMatch(/DataForSEO|DATAFORSEO|\.env/);
    expect(warn).toHaveBeenCalledWith("[relevés] message d'origine :", raw);
  });

  it.each(["Relevé terminé.", "Un nouveau message de DataForSEO que personne n'a prévu.", "L'API Backlinks de DataForSEO n'est pas activée sur votre compte."])(
    "message non reconnu inchangé : %s",
    (raw) => {
      warn.mockClear();
      expect(plainServerMessage(raw)).toBe(raw);
      expect(warn).not.toHaveBeenCalled();
    },
  );
});
