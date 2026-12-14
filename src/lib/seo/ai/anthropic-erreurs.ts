/**
 * Erreurs de l'API Anthropic directe, traduites en `AiError` (messages français, jamais la clé). Fichier pur.
 *
 * Corps d'erreur : `{"type":"error","error":{"type":"<type>","message":"…"}}`, en réponse HTTP ou en événement `error` d'un flux déjà
 * ouvert (HTTP 200). Types : `invalid_request_error` (400), `authentication_error` (401), `billing_error` (402),
 * `permission_error` (403), `not_found_error` (404), `request_too_large` (413), `rate_limit_error` (429), `api_error` (500),
 * `timeout_error` (504), `overloaded_error` (529).
 *
 * Crédit épuisé : l'API répond 400 `invalid_request_error` « Your credit balance is too low to access the Anthropic API… » (ou 402
 * `billing_error`) : reconnu par le type, le statut OU le texte.
 */
import { AiError, cleanProviderMessage, parseRetryAfter } from "./errors";

export const ANTHROPIC_CONSOLE_URL = "console.anthropic.com";

const MESSAGE_CREDIT = `Le crédit de l'API Anthropic est épuisé (ou le plafond de dépense de l'organisation est atteint) : rechargez le compte ou relevez la limite sur ${ANTHROPIC_CONSOLE_URL} (Plans & Billing), puis réessayez.`;
const MESSAGE_CLE = `Anthropic a refusé la clé : vérifiez ANTHROPIC_API_KEY dans le fichier .env du serveur (clé créée sur ${ANTHROPIC_CONSOLE_URL}, organisation active, droits suffisants), puis redémarrez l'application.`;

const TYPE_VERS_STATUT: Readonly<Record<string, number>> = {
  invalid_request_error: 400,
  authentication_error: 401,
  billing_error: 402,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  timeout_error: 504,
  overloaded_error: 529,
};

const RE_CREDIT = /credit balance is too low|credit balance|purchase credits|plans\s*&\s*billing/i;
const RE_LIMITE_USAGE = /usage limits?|spend(ing)? limit|regain access/i;

const RE_PENSEE = /bound to a different conversation|thinking[^.]{0,60}signature|signature[^.]{0,60}thinking|invalid[^.]{0,40}signature|redacted_thinking|thinking block/i;
const erreursPensee = new WeakSet<AiError>();

/** Vrai pour un 400 qui refuse un bloc de pensée renvoyé (signature invalide, liée à une autre conversation) : le port peut réessayer sans pensée. */
export const estErreurPensee = (e: unknown): boolean => e instanceof AiError && erreursPensee.has(e);

export interface InfoErreurAnthropic {
  status?: number;
  /** `error.type` du corps. */
  type?: string | null;
  message?: string | null;
  /** En-tête `retry-after`. */
  retryAfter?: string | null;
  key?: string | null;
}

/** Corps d'erreur JSON (ou texte brut) -> `{ type, message }` ; jamais d'exception. */
export function lireCorpsErreurAnthropic(texte: string): { type: string | null; message: string | null } {
  try {
    const json: unknown = JSON.parse(texte);
    const err = typeof json === "object" && json !== null ? (json as { error?: unknown }).error : undefined;
    if (typeof err === "object" && err !== null) {
      const { type, message } = err as { type?: unknown; message?: unknown };
      return { type: typeof type === "string" ? type : null, message: typeof message === "string" ? message : null };
    }
  } catch {
    // corps non JSON : repris tel quel (borné et nettoyé plus loin)
  }
  return { type: null, message: texte.trim() === "" ? null : texte.trim() };
}

/** Traduit une erreur Anthropic (statut HTTP et/ou type du corps) en `AiError`. */
export function erreurAnthropic(info: InfoErreurAnthropic): AiError {
  const status = info.status ?? (info.type ? TYPE_VERS_STATUT[info.type] : undefined);
  const detail = cleanProviderMessage(info.message, info.key);
  const avec = (base: string): string => (detail ? `${base} Détail du fournisseur : ${detail}` : base);

  if (info.type === "billing_error" || status === 402 || (info.message && RE_CREDIT.test(info.message))) {
    return new AiError("credit", MESSAGE_CREDIT, { status: status ?? 402 });
  }
  if (status === 401 || status === 403 || info.type === "authentication_error" || info.type === "permission_error") {
    return new AiError("auth", MESSAGE_CLE, { status: status ?? 401 });
  }
  if (info.message && RE_LIMITE_USAGE.test(info.message)) {
    return new AiError("credit", avec(`Une limite d'usage de l'organisation Anthropic est atteinte : relevez-la sur ${ANTHROPIC_CONSOLE_URL} ou attendez sa réinitialisation.`), { status });
  }
  if (status === 429 || info.type === "rate_limit_error") {
    const retryAfterSeconds = parseRetryAfter(info.retryAfter);
    const attente = retryAfterSeconds !== undefined ? ` Délai conseillé : ${retryAfterSeconds} s.` : "";
    return new AiError("rate_limited", `Anthropic limite le nombre de requêtes ou de jetons : réessayez dans quelques instants.${attente}`, { status: 429, retryAfterSeconds });
  }
  if (status === 529 || info.type === "overloaded_error") {
    return new AiError("server", "Les serveurs d'Anthropic sont surchargés (erreur 529) : réessayez dans quelques minutes.", { status: 529 });
  }
  if (status === 408 || status === 504 || info.type === "timeout_error") {
    return new AiError("timeout", "Le fournisseur d'IA n'a pas répondu à temps : réessayez dans un instant.", { status: status ?? 504 });
  }
  if (status === 413 || info.type === "request_too_large") {
    return new AiError("bad_request", avec("La requête envoyée à Anthropic est trop volumineuse : raccourcissez la discussion ou démarrez-en une nouvelle."), { status: 413 });
  }
  if (status !== undefined && status >= 500) {
    return new AiError("server", "Le fournisseur d'IA est momentanément indisponible : réessayez dans quelques minutes.", { status });
  }
  if (status === 400 || info.type === "invalid_request_error") {
    const e = new AiError("bad_request", avec("Anthropic a refusé la requête (paramètres invalides)."), { status: status ?? 400 });
    // Détecté sur le message BRUT (le détail cité à l'utilisateur est tronqué à 200 caractères).
    if (info.message && RE_PENSEE.test(info.message)) erreursPensee.add(e);
    return e;
  }
  if (status === 404 || info.type === "not_found_error") {
    return new AiError("bad_request", avec("Anthropic ne connaît pas le modèle demandé (404) : vérifiez SEO_CHAT_MODEL."), { status: 404 });
  }
  if (status !== undefined) return new AiError("bad_request", avec(`Réponse inattendue d'Anthropic (statut ${status}).`), { status });
  return new AiError("server", avec("Anthropic a interrompu la réponse en cours de route."));
}
