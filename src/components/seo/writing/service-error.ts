import { ApiError } from "@/lib/api-client";

/**
 * Lecture d'une erreur d'API par les écrans de la recherche de mots-clés et de la rédaction (logique pure).
 * 402 = plafond de dépense atteint, 503 = service non configuré ; tout le reste est une erreur ordinaire dont on
 * affiche le message français renvoyé par le serveur. Aucune clé ni donnée interne n'apparaît jamais dans ces textes.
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

const FALLBACK_MESSAGE = "Une erreur est survenue. Réessayez dans un instant.";

const TITLES: Record<PaidService, Record<"cap_reached" | "not_configured", string>> = {
  ai: { cap_reached: "Plafond de dépense IA atteint", not_configured: "IA non configurée" },
  labs: { cap_reached: "Plafond DataForSEO atteint", not_configured: "DataForSEO non configuré" },
};

const DEFAULT_MESSAGES: Record<PaidService, Record<"cap_reached" | "not_configured", string>> = {
  ai: {
    cap_reached: "Le plafond mensuel de dépense IA est atteint : aucune génération n'est possible avant le mois prochain, sauf si vous le relevez dans les Paramètres.",
    not_configured: "La clé de l'IA n'est pas configurée sur le serveur : les actions IA sont désactivées. Ajoutez OPENROUTER_API_KEY, puis redémarrez l'application.",
  },
  labs: {
    cap_reached: "Le plafond mensuel DataForSEO est atteint : aucune recherche payante n'est possible avant le mois prochain.",
    not_configured: "Les identifiants DataForSEO ne sont pas configurés sur le serveur : les recherches de mots-clés sont désactivées.",
  },
};

/** Statut HTTP d'une erreur d'API ; nul pour toute autre erreur. */
export function errorStatus(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null;
}

/** Message utilisable : celui de l'erreur s'il est lisible (français, court), sinon un message générique. */
function safeMessage(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const message = error.message.trim();
  if (!message || message.length > 400) return null;
  // Les messages de repli du client d'API (« Erreur 500 ») ne disent rien à l'utilisateur.
  if (/^Erreur \d{3}$/.test(message)) return null;
  return message;
}

/** Décrit une erreur pour l'affichage. Le message du serveur est repris tel quel quand il existe (il est en français et sans secret). */
export function describeServiceError(error: unknown, service: PaidService): ServiceErrorInfo {
  const status = errorStatus(error);
  const message = safeMessage(error);
  if (status === 402) {
    return { kind: "cap_reached", title: TITLES[service].cap_reached, message: message ?? DEFAULT_MESSAGES[service].cap_reached, settingsAnchor: service === "ai" ? "ia" : "releves" };
  }
  if (status === 503) {
    return { kind: "not_configured", title: TITLES[service].not_configured, message: message ?? DEFAULT_MESSAGES[service].not_configured, settingsAnchor: service === "ai" ? "ia" : "releves" };
  }
  return { kind: "other", title: "Action impossible", message: message ?? FALLBACK_MESSAGE, settingsAnchor: null };
}

/** Vrai si l'erreur est une annulation voulue par l'utilisateur (AbortController) : à ne pas afficher. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError");
}
