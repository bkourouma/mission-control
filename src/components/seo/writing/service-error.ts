import { errorCode } from "@/components/seo/keywords-research/api-errors";
import { ApiError } from "@/lib/api-client";
import { isTechnicalText, messageNature } from "./message-nature";

/**
 * Lecture d'une erreur d'API par les écrans de la recherche de mots-clés et de la rédaction (logique pure).
 * 402 = plafond de dépense atteint (ou crédit épuisé chez le fournisseur, si le message le dit), 503 = service non
 * configuré seulement si le serveur le dit (code `not_configured` ou phrase reconnue) ; tout le reste est une erreur ordinaire dont on affiche le message français renvoyé par le serveur. Aucune clé
 * ni donnée interne n'apparaît jamais dans ces textes.
 */

/** Service payant à l'origine de l'erreur : l'IA (OpenRouter) ou les données de mots-clés (DataForSEO). */
export type PaidService = "ai" | "labs";

export type ServiceErrorKind = "cap_reached" | "not_configured" | "other";

export interface ServiceErrorInfo {
  kind: ServiceErrorKind;
  title: string;
  message: string;
  /** Ancre de l'écran Paramètres où corriger le problème ; nulle pour une erreur ordinaire. */
  settingsAnchor: "ia" | "releves" | null;
}

/** Titre d'une erreur ordinaire ; un écran peut le remplacer par le sien. */
export const OTHER_TITLE = "Action impossible";
const FALLBACK_MESSAGE = "Une erreur est survenue. Réessayez dans un instant.";

const TITLES: Record<PaidService, Record<"cap_reached" | "not_configured", string>> = {
  ai: { cap_reached: "Plafond de dépense IA atteint", not_configured: "IA non configurée" },
  labs: { cap_reached: "Plafond de dépense des recherches atteint", not_configured: "Recherche de mots-clés non activée" },
};

const DEFAULT_MESSAGES: Record<PaidService, Record<"cap_reached" | "not_configured", string>> = {
  ai: {
    cap_reached: "Le plafond mensuel de dépense IA est atteint : aucune génération n'est possible avant le mois prochain, sauf si vous le relevez dans les Paramètres.",
    not_configured: "L'IA n'est pas encore activée : ses actions sont désactivées. Demandez à la personne qui administre le tableau de bord de l'activer (voir Paramètres, section IA).",
  },
  labs: {
    cap_reached: "Le plafond mensuel des recherches payantes est atteint : aucune recherche n'est possible avant le mois prochain.",
    not_configured: "Le service de mesure des mots-clés n'est pas connecté : les recherches sont désactivées. Transmettez ce message à la personne qui administre le tableau de bord.",
  },
};

/** Statut HTTP d'une erreur d'API ; nul pour toute autre erreur. */
export function errorStatus(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null;
}

/** Vrai si le message est écrit pour un développeur (variable, fichier .env, commande npm, fournisseur d'IA, détail cité) : il ne doit pas atteindre l'écran. */
export const isTechnicalMessage = isTechnicalText;

/** Textes de remplacement des messages techniques qui ne relèvent ni du plafond ni d'un service non configuré. */
export const AUTH_REFUSED_MESSAGE = "Le service a refusé la connexion. Prévenez la personne qui administre le tableau de bord.";
export const TEMPORARY_FAILURE_MESSAGE = "Le service est momentanément indisponible. Réessayez dans quelques minutes.";
export const QUOTA_REACHED_MESSAGE = "Le quota du service est atteint. Réessayez plus tard.";
const CREDIT_TITLE = "Crédit du service épuisé";
export const CREDIT_EXHAUSTED_MESSAGE = "Le crédit du compte utilisé par ce service est épuisé. Prévenez la personne qui administre le tableau de bord.";

const warned = new Set<string>();

/**
 * Texte lisible qui dit la nature d'un message technique ; le message d'origine reste dans la console (une seule fois).
 * Une cause n'est nommée que si le serveur la dit ; le 402 suffit à parler du plafond, un 503 ne suffit pas à dire
 * qu'un réglage manque.
 */
function technicalReplacement(message: string, service: PaidService, status: number | null): string {
  if (!warned.has(message)) {
    warned.add(message);
    console.warn("[service] message technique masqué à l'écran :", message);
  }
  switch (messageNature(message)) {
    case "refused":
      return AUTH_REFUSED_MESSAGE;
    case "credit":
      return CREDIT_EXHAUSTED_MESSAGE;
    case "cap":
      return DEFAULT_MESSAGES[service].cap_reached;
    case "quota":
      return QUOTA_REACHED_MESSAGE;
    case "outage":
      return TEMPORARY_FAILURE_MESSAGE;
    case "config":
      return DEFAULT_MESSAGES[service].not_configured;
    default:
      return status === 402 ? DEFAULT_MESSAGES[service].cap_reached : FALLBACK_MESSAGE;
  }
}

/** Message reçu du serveur et affiché tel quel par un écran : remplacé seulement s'il est technique. */
export function readableMessage(message: string, service: PaidService): string {
  return isTechnicalMessage(message) ? technicalReplacement(message, service, null) : message;
}

/** Message de repli du client d'API (« Erreur 500 ») : il ne dit rien à l'utilisateur. */
const BARE_STATUS = /^Erreur \d{3}$/;

const rawMessage = (error: unknown): string => (error instanceof Error ? error.message.trim() : "");

/** Message utilisable : celui de l'erreur s'il est lisible (français, court, sans détail technique), sinon un message générique. */
function safeMessage(error: unknown, service: PaidService): string | null {
  const message = rawMessage(error);
  if (!message) return null;
  // Un message du serveur qui cite une variable, un fichier .env ou une commande est remplacé selon sa nature.
  if (isTechnicalMessage(message)) return technicalReplacement(message, service, errorStatus(error));
  if (message.length > 400) return null;
  if (BARE_STATUS.test(message)) return null;
  return message;
}

/** Décrit une erreur pour l'affichage. Le message du serveur est repris tel quel quand il existe (il est en français et sans secret). */
export function describeServiceError(error: unknown, service: PaidService): ServiceErrorInfo {
  const status = errorStatus(error);
  const raw = rawMessage(error);
  const message = safeMessage(error, service);
  // Crédit du compte épuisé chez le fournisseur : ce n'est pas le plafond réglé dans l'application, le relever n'y changerait rien.
  if (messageNature(raw) === "credit") {
    return { kind: "other", title: CREDIT_TITLE, message: message ?? CREDIT_EXHAUSTED_MESSAGE, settingsAnchor: null };
  }
  if (status === 402) {
    return { kind: "cap_reached", title: TITLES[service].cap_reached, message: message ?? DEFAULT_MESSAGES[service].cap_reached, settingsAnchor: service === "ai" ? "ia" : "releves" };
  }
  if (status === 503) {
    // Un 503 peut venir d'un intermédiaire : « non configuré » seulement si le code ou la phrase du serveur le dit.
    const code = error instanceof ApiError ? (error.errorCode ?? errorCode(error)) : null;
    const nature = messageNature(raw);
    if (code === "not_configured" || nature === "config") {
      return { kind: "not_configured", title: TITLES[service].not_configured, message: message ?? DEFAULT_MESSAGES[service].not_configured, settingsAnchor: service === "ai" ? "ia" : "releves" };
    }
    // Texte ni codé ni reconnu : il reste dans la console, aucune cause n'est avancée.
    if (!code && nature === "unknown" && raw && !BARE_STATUS.test(raw)) {
      if (!isTechnicalMessage(raw) && !warned.has(raw)) {
        warned.add(raw);
        console.warn("[service] message non reconnu masqué à l'écran :", raw);
      }
      return { kind: "other", title: OTHER_TITLE, message: FALLBACK_MESSAGE, settingsAnchor: null };
    }
    return { kind: "other", title: OTHER_TITLE, message: message ?? TEMPORARY_FAILURE_MESSAGE, settingsAnchor: null };
  }
  return { kind: "other", title: OTHER_TITLE, message: message ?? FALLBACK_MESSAGE, settingsAnchor: null };
}

/** Vrai si l'erreur est une annulation voulue par l'utilisateur (AbortController) : à ne pas afficher. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError");
}
