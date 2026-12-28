// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DataForSeoNotConfiguredError, translateApiError } from "@/lib/dataforseo/errors";
import { erreurAnthropic } from "@/lib/seo/ai/anthropic-erreurs";
import { MODEL_UNAVAILABLE_NO_ANSWER_MESSAGE } from "@/lib/seo/ai-visibility/runner";
import { NOT_CONFIGURED_MESSAGE } from "@/lib/seo/rank-collect";
import { MESSAGE_CLE_PAGESPEED_ABSENTE } from "@/lib/seo/superviseur/centre/lanceurs/vitesse";
import { MESSAGE_VISIBILITE_PARTIELLE } from "@/lib/seo/superviseur/centre/suivi-runs";
import { MESSAGE_ANTHROPIC_NON_CONFIGURE } from "@/lib/seo/ai/anthropic-client";
import { MESSAGES_MOTEUR } from "@/lib/seo/chat/moteur-logique";
import { messageSur } from "@/lib/seo/chat/masquage";
import { MESSAGE_ERREUR_SANS_DETAIL, MESSAGE_IA_NON_CONFIGUREE, messageEchec, messageLisible, texteSansReglage } from "./messages-lisibles";

describe("messageLisible", () => {
  it("reformule les messages d'IA non configurée, même après le masquage du serveur", () => {
    expect(messageLisible(messageSur(MESSAGES_MOTEUR.IA_NON_CONFIGUREE))).toBe(MESSAGE_IA_NON_CONFIGUREE);
    expect(messageLisible(messageSur(MESSAGE_ANTHROPIC_NON_CONFIGURE))).toBe(MESSAGE_IA_NON_CONFIGUREE);
  });
  it("contre-exemple : une erreur de jeton GitHub n'est jamais présentée comme une IA ou un abonnement non configuré", () => {
    const m = messageLisible("Aucun jeton GitHub (GITHUB_TOKEN) n'est configuré côté serveur.");
    expect(m).toContain("GitHub");
    expect(m).not.toMatch(/GITHUB_TOKEN|IA |abonnement/);
    const autre = messageLisible("GITHUB_TOKEN refusé (401) : vérifiez ses droits.");
    expect(autre).toBe("Un réglage du serveur refusé (401) : vérifiez ses droits.");
  });
  it("aucune commande ni nom de réglage ; le reste passe tel quel", () => {
    expect(messageLisible("Lancez npm run db:migrate")).toBe("Lancez la commande « db:migrate »");
    for (const vide of ["", "  "]) expect(messageLisible(vide)).toBe(MESSAGE_ERREUR_SANS_DETAIL);
    expect(messageLisible("Le plafond est atteint.")).toBe("Le plafond est atteint.");
    expect(messageLisible("Le jeton GitHub n'est envoyé qu'à api.github.com.")).toBe("Le jeton GitHub n'est envoyé qu'à api.github.com.");
  });
});

/** Message écrit au milieu d'une fonction du serveur : vérifie qu'il y est toujours, mot pour mot. */
function duServeur(fichier: string, message: string): string {
  expect(readFileSync(new URL(`../../../lib/seo/${fichier}`, import.meta.url), "utf8")).toContain(message);
  return message;
}

describe("messageLisible : messages réels du serveur qui citent un réglage", () => {
  const cas: [string, () => string, RegExp][] = [
    ["DataForSEO sans identifiants", () => new DataForSeoNotConfiguredError().message, /identifiants DataForSEO .* ne sont pas renseignés/],
    ["relevé de positions sans identifiants", () => NOT_CONFIGURED_MESSAGE, /identifiants DataForSEO .* ne sont pas renseignés/],
    ["DataForSEO refuse les identifiants", () => translateApiError(401).message, /DataForSEO .* a refusé les identifiants/],
    ["fusion sans jeton (décision)", () => duServeur("autopilote/fusion.ts", "Aucun jeton de fusion n'est configuré côté serveur (GITHUB_MERGE_TOKEN)."), /autorisation de fusion .* n'est pas configurée/],
    ["fusion sans jeton (action)", () => duServeur("autopilote/fusion.ts", "Aucun jeton de fusion n'est configuré côté serveur (GITHUB_MERGE_TOKEN) : la PR ne peut pas être fusionnée d'ici."), /autorisation de fusion .* n'est pas configurée/],
    ["fusion sans jeton (passage)", () => duServeur("autopilote/fusion.ts", "Aucun jeton de fusion (GITHUB_MERGE_TOKEN) : aucune fusion automatique."), /autorisation de fusion .* n'est pas configurée/],
    ["modèle du chat inconnu", () => erreurAnthropic({ status: 404, type: null, message: null } as never).message, /modèle d'IA choisi pour le chat n'est pas reconnu/],
    ["Bing sans clé", () => duServeur("bing/sync.ts", "La clé d'API Bing Webmaster Tools n'est pas configurée sur le serveur (BING_WEBMASTER_API_KEY)."), /Bing Webmaster Tools n'est pas configurée/],
    ["PageSpeed sans clé", () => MESSAGE_CLE_PAGESPEED_ABSENTE, /PageSpeed .* n'est pas configurée/],
    ["visibilité IA partielle", () => MESSAGE_VISIBILITE_PARTIELLE, /^Partiel.*les autres ont répondu/],
    ["visibilité IA sans réponse", () => MODEL_UNAVAILABLE_NO_ANSWER_MESSAGE, /Aucun modèle d'IA n'a répondu/],
  ];
  it.each(cas)("%s", (_nom, message, attendu) => {
    const brut = message();
    for (const lisible of [messageLisible(brut), texteSansReglage(brut)]) {
      expect(lisible).toMatch(attendu);
      expect(lisible).not.toMatch(/[A-Z][A-Z0-9]*_[A-Z0-9_]+|\.env|npm run/);
      expect(lisible).not.toBe(MESSAGE_ERREUR_SANS_DETAIL);
    }
  });

  it("jamais de cause fausse : un message voisin mais inconnu garde sa phrase, sans le nom du réglage", () => {
    for (const [m, attendu] of [
      ["DATAFORSEO_LOGIN expiré", "Un réglage du serveur expiré"],
      ["GITHUB_MERGE_TOKEN refusé (403)", "Un réglage du serveur refusé (403)"],
      ["BING_WEBMASTER_API_KEY invalide", "Un réglage du serveur invalide"],
      ["SEO_CHAT_MODEL trop lent", "Un réglage du serveur trop lent"],
    ])
      expect(messageLisible(m)).toBe(attendu);
  });
});

describe("messageEchec", () => {
  it("le repli de l'écran remplace un message vide ou une panne du navigateur ; tout autre message garde sa phrase", () => {
    const repli = "La liste n'a pas pu être chargée.";
    for (const e of [null, new Error(""), new Error("  "), new TypeError("Failed to fetch"), new SyntaxError("Unexpected token <")]) expect(messageEchec(e, repli)).toBe(repli);
    expect(messageEchec(new Error("Le build échoue : FOO_KEY absente."), repli)).toBe("Le build échoue : un réglage du serveur absent.");
    expect(messageEchec(new Error("Ce site est archivé."), repli)).toBe("Ce site est archivé.");
    expect(messageEchec(new DataForSeoNotConfiguredError(), repli)).toMatch(/identifiants DataForSEO/);
  });
});

describe("texteSansReglage", () => {
  it("garde la phrase d'information, et ses codes d'état, sans le nom du réglage", () => {
    expect(texteSansReglage("Fusion ignorée (GITHUB_TOKEN) pour la PR 12.")).toBe("Fusion ignorée pour la PR 12.");
    expect(texteSansReglage("Vérifiez OPENROUTER_API_KEY dans le fichier .env")).toBe("Vérifiez un réglage du serveur dans le fichier de réglages");
    expect(texteSansReglage("État : PR_OPEN, puis MERGE_TOKEN_MISSING")).toBe("État : PR_OPEN, puis MERGE_TOKEN_MISSING");
  });
});
