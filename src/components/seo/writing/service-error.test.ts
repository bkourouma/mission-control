import { describe, expect, it, vi } from "vitest";
import { CodedApiError } from "@/components/seo/keywords-research/api-errors";
import { ApiError } from "@/lib/api-client";
import { DataForSeoNotConfiguredError, translateApiError } from "@/lib/dataforseo/errors";
import { aiErrorFromHttp } from "@/lib/seo/ai/errors";
import { CITY_NOT_CONFIGURED_MESSAGE } from "@/lib/seo/keyword-location";
import { STRATEGY_NOT_CONFIGURED_MESSAGE } from "@/lib/seo/keywords-research/strategy-run";
import { NOT_CONFIGURED_MESSAGE } from "@/lib/seo/rank-collect";
import * as M from "./server-messages.fixtures";
import { AUTH_REFUSED_MESSAGE, CREDIT_EXHAUSTED_MESSAGE, TEMPORARY_FAILURE_MESSAGE, describeServiceError, isTechnicalMessage, readableMessage } from "./service-error";

describe("describeServiceError : textes du service de mots-clés (labs)", () => {
  it("plafond atteint (402) sans message serveur : titre et texte en français simple", () => {
    const info = describeServiceError(new ApiError(402, ""), "labs");
    expect(info.kind).toBe("cap_reached");
    expect(info.title).toBe("Plafond de dépense des recherches atteint");
    expect(info.message).toBe(
      "Le plafond mensuel des recherches payantes est atteint : aucune recherche n'est possible avant le mois prochain.",
    );
    expect(info.message).not.toContain("Paramètres");
    expect(info.settingsAnchor).toBe("releves");
  });

  it("503 sans code ni phrase reconnue : jamais « non configuré », l'original reste dans la console", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(describeServiceError(new ApiError(503, ""), "labs")).toEqual({ kind: "other", title: "Action impossible", message: TEMPORARY_FAILURE_MESSAGE, settingsAnchor: null });
    expect(describeServiceError(new ApiError(503, "upstream connect error"), "ai")).toEqual({
      kind: "other",
      title: "Action impossible",
      message: "Une erreur est survenue. Réessayez dans un instant.",
      settingsAnchor: null,
    });
    expect(warn).toHaveBeenCalledWith(expect.any(String), "upstream connect error");
    warn.mockRestore();
  });

  it("503 : toutes les phrases « non configuré » réelles du serveur sont reconnues, avec ou sans code", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const messages = [
      ...M.NOT_CONFIGURED,
      ...M.NOT_CONFIGURED_OTHER,
      CITY_NOT_CONFIGURED_MESSAGE, // src/lib/seo/keyword-location.ts
      STRATEGY_NOT_CONFIGURED_MESSAGE, // src/lib/seo/keywords-research/strategy-run.ts
      NOT_CONFIGURED_MESSAGE, // src/lib/seo/rank-collect.ts
      // src/lib/seo/originality/quote.ts
      "DataForSEO n'est pas configuré et ce site n'a pas d'autre texte à comparer : ajoutez les identifiants DataForSEO ou rédigez d'autres textes.",
      // recherche-reponse.ts et keywords-api.ts (replis)
      "DataForSEO n'est pas configuré.",
      "Les identifiants DataForSEO ne sont pas configurés sur le serveur.",
    ];
    for (const m of messages) expect(describeServiceError(new ApiError(503, m), "labs").kind, m).toBe("not_configured");
    expect(describeServiceError(new ApiError(503, "", "not_configured"), "ai").title).toBe("IA non configurée");
    expect(describeServiceError(new CodedApiError(503, "", "not_configured"), "labs").kind).toBe("not_configured");
    warn.mockRestore();
  });

  it("service non configuré (503, code) sans message serveur : pas de nom de variable ni de fichier .env", () => {
    const info = describeServiceError(new ApiError(503, "", "not_configured"), "labs");
    expect(info.kind).toBe("not_configured");
    expect(info.title).toBe("Recherche de mots-clés non activée");
    expect(info.message).toBe(
      "Le service de mesure des mots-clés n'est pas connecté : les recherches sont désactivées. Transmettez ce message à la personne qui administre le tableau de bord.",
    );
    expect(info.message).not.toMatch(/DATAFORSEO|\.env/);
    expect(info.settingsAnchor).toBe("releves");
  });

  it("message serveur technique (variable, .env, npm run) : remplacé par le message par défaut", () => {
    const withVariable = describeServiceError(new ApiError(503, "Définissez DATAFORSEO_LOGIN sur le serveur."), "labs");
    expect(withVariable.message).toBe(
      "Le service de mesure des mots-clés n'est pas connecté : les recherches sont désactivées. Transmettez ce message à la personne qui administre le tableau de bord.",
    );
    const withEnv = describeServiceError(new ApiError(503, "Ajoutez la clé dans le fichier .env."), "labs");
    expect(withEnv.message).not.toContain(".env");
    const withNpm = describeServiceError(new ApiError(402, "Lancez npm run seed."), "labs");
    expect(withNpm.message).toBe(
      "Le plafond mensuel des recherches payantes est atteint : aucune recherche n'est possible avant le mois prochain.",
    );
  });

  it("message serveur lisible (402) : repris tel quel", () => {
    const info = describeServiceError(new ApiError(402, "Plafond atteint ce mois-ci."), "labs");
    expect(info.message).toBe("Plafond atteint ce mois-ci.");
  });

  it("autre erreur technique : message générique, aucun repli sur le texte serveur", () => {
    const info = describeServiceError(new ApiError(500, "Erreur DATAFORSEO_LOGIN"), "labs");
    expect(info.kind).toBe("other");
    expect(info.title).toBe("Action impossible");
    expect(info.message).toBe("Une erreur est survenue. Réessayez dans un instant.");
    expect(info.settingsAnchor).toBeNull();
  });
});

describe("isTechnicalMessage", () => {
  it("repère les noms de variables, les fichiers .env et les commandes npm run", () => {
    expect(isTechnicalMessage("Variable OPENROUTER_API_KEY absente")).toBe(true);
    expect(isTechnicalMessage("Voir le fichier .env")).toBe(true);
    expect(isTechnicalMessage("Lancez npm run build")).toBe(true);
  });

  it("laisse passer les messages français ordinaires, y compris avec des sigles", () => {
    expect(isTechnicalMessage("Le plafond mensuel est atteint.")).toBe(false);
    expect(isTechnicalMessage("Clé IA et DataForSEO : réessayez plus tard.")).toBe(false);
    expect(isTechnicalMessage("Plafond invalide.")).toBe(false);
  });
});

describe("messages techniques : remplacement selon la nature du problème", () => {
  it("refus d'authentification (502) : les deux messages exacts du serveur, jamais « Réessayez »", () => {
    const messages = [translateApiError(401).message, aiErrorFromHttp(401).message];
    expect(messages).toEqual([
      "DataForSEO a refusé les identifiants : vérifiez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD (page « API Access » de votre compte DataForSEO).",
      "Le fournisseur d'IA a refusé la clé : vérifiez OPENROUTER_API_KEY dans le fichier .env du serveur.",
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const [message, service] of [[messages[0], "labs"], [messages[1], "ai"]] as const) {
      const info = describeServiceError(new ApiError(502, message), service);
      describeServiceError(new ApiError(502, message), service); // nouveau rendu
      expect(info.message).toBe("Le service a refusé la connexion. Prévenez la personne qui administre le tableau de bord.");
      expect(info.message).toBe(AUTH_REFUSED_MESSAGE);
    }
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.map((call) => call[1])).toEqual(messages);
    warn.mockRestore();
  });

  it("configuration manquante, quota et panne passagère", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readableMessage(new DataForSeoNotConfiguredError().message, "labs")).toContain("n'est pas connecté");
    expect(readableMessage("L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY pour construire un brief.", "ai")).toContain("pas encore activée");
    expect(readableMessage("La variable OPENROUTER_BASE_URL du fichier .env du serveur n'est pas une adresse http(s) valide.", "ai")).toContain("pas encore activée");
    expect(readableMessage("Le quota est atteint : renseignez PAGESPEED_API_KEY.", "labs")).toBe("Le quota du service est atteint. Réessayez plus tard.");
    expect(readableMessage("Service momentanément indisponible (voir .env).", "ai")).toBe(
      "Le service est momentanément indisponible. Réessayez dans quelques minutes.",
    );
    warn.mockRestore();
  });

  it("message lisible : repris tel quel, sans rien dans la console", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const message = translateApiError(402).message;
    expect(readableMessage(message, "labs")).toBe(message);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("messages réels du serveur (IA)", () => {
  const show = (message: string, status: number) => describeServiceError(new ApiError(status, message), "ai");

  it("non configuré, clé refusée, crédit épuisé : chacun sa cause, son titre et son lien", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const m of M.NOT_CONFIGURED) expect(show(m, 503), m).toMatchObject({ kind: "not_configured", title: "IA non configurée", message: expect.stringContaining("pas encore activée") });
    for (const m of M.REFUSED_AI) expect(show(m, 502), m).toMatchObject({ kind: "other", message: AUTH_REFUSED_MESSAGE });
    // 402 comme le plafond de l'application, mais relever le plafond n'y changerait rien.
    for (const m of M.CREDIT_AI) expect(show(m, 402), m).toEqual({ kind: "other", title: "Crédit du service épuisé", message: CREDIT_EXHAUSTED_MESSAGE, settingsAnchor: null });
    warn.mockRestore();
  });

  it("erreur de requête inconnue ou message inattendu : générique, quel que soit le statut (sauf 402)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const m of [...M.UNKNOWN_REQUEST, ...M.UNEXPECTED]) {
      for (const status of [422, 500, 502, 503]) {
        expect(show(m, status), m).toEqual({ kind: "other", title: "Action impossible", message: "Une erreur est survenue. Réessayez dans un instant.", settingsAnchor: null });
      }
      expect(readableMessage(m, "ai")).toBe("Une erreur est survenue. Réessayez dans un instant.");
    }
    warn.mockRestore();
  });

  it("panne passagère : jamais un réglage manquant, même en 503", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const m of M.OUTAGE) {
      const info = show(m, 503);
      expect(info.kind, m).toBe("other");
      expect([m, TEMPORARY_FAILURE_MESSAGE]).toContain(info.message);
      expect(info.message).not.toMatch(M.FORBIDDEN_ON_SCREEN);
    }
    expect(show("Erreur 503", 503)).toMatchObject({ kind: "other", message: TEMPORARY_FAILURE_MESSAGE });
    warn.mockRestore();
  });
});
