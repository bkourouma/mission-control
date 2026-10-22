/**
 * Accès au client IA pour le moteur de rédaction, et traduction de ses erreurs en réponses HTTP.
 *
 * Le moteur ne parle jamais directement à `@/lib/seo/ai/client` : il reçoit un `AiPort` (par défaut le client
 * partagé), ce qui permet aux tests de le simuler sans réseau ni clé.
 */
import { HttpError } from "@/lib/http";
import { aiComplete, aiStream, getAiState } from "@/lib/seo/ai/client";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiCallOptions, AiCompleteOptions, AiCompleteResult, AiState, AiTextStream } from "@/lib/seo/ai/types";

export interface AiPort {
  getAiState(): AiState;
  aiComplete<T>(options: AiCompleteOptions<T>): Promise<AiCompleteResult<T>>;
  aiStream(options: AiCallOptions): AiTextStream;
}

/** Client IA partagé (OpenRouter). */
export const defaultAiPort: AiPort = { getAiState, aiComplete, aiStream };

/** Statut HTTP renvoyé pour chaque code d'erreur du client IA. */
export const AI_ERROR_STATUS: Record<AiError["code"], number> = {
  not_configured: 503, // IA non configurée (pas de clé)
  cap_reached: 402, // plafond mensuel atteint
  credit: 402, // crédit OpenRouter épuisé
  auth: 502,
  refused: 422,
  bad_request: 502,
  timeout: 504,
  rate_limited: 429,
  server: 502,
  network: 502,
  invalid_output: 502,
  aborted: 499,
};

/** Traduit une erreur du client IA en `HttpError` (message français, jamais de secret) ; renvoie null pour toute autre erreur. */
export function aiHttpError(err: unknown): HttpError | null {
  if (!(err instanceof AiError)) return null;
  return new HttpError(AI_ERROR_STATUS[err.code] ?? 502, err.message);
}

/** Lève 503 « IA non configurée » avant tout travail coûteux (lecture de pages, appel SERP) quand la clé manque. */
export function assertAiConfigured(ai: AiPort): void {
  const state = ai.getAiState();
  if (!state.configured) {
    throw new HttpError(503, state.message ?? "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur, puis redémarrez l'application.");
  }
}
