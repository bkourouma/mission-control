import type { AiErrorCode } from "./types";

/** Erreur du client IA. Les messages sont en français et ne contiennent jamais la clé. */
export class AiError extends Error {
  readonly code: AiErrorCode;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  /** Coût (USD) déjà facturé et enregistré pour l'appel qui a échoué, s'il y en a un. */
  readonly costUsd?: number;
  /** Jetons d'entrée et de sortie (estimés ou rapportés) de l'appel facturé qui a échoué ou a été arrêté ; absents si rien n'a été facturé. */
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  constructor(
    code: AiErrorCode,
    message: string,
    options: { status?: number; retryAfterSeconds?: number; costUsd?: number; inputTokens?: number; outputTokens?: number } = {},
  ) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.status = options.status;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.costUsd = options.costUsd;
    this.inputTokens = options.inputTokens;
    this.outputTokens = options.outputTokens;
  }
}

const PROVIDER_MESSAGE_MAX = 200;

/** Retire la clé et les motifs de jeton (`sk-or-…`, `Bearer …`) d'un texte venu du fournisseur. */
export function scrubSecrets(text: string, key?: string | null): string {
  let out = text;
  if (key && key.length > 0) out = out.split(key).join("[clé masquée]");
  out = out.replace(/sk-or-[A-Za-z0-9_-]+/g, "[clé masquée]");
  out = out.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[clé masquée]");
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [masqué]");
  return out;
}

/** Message du fournisseur nettoyé et tronqué, prêt à être cité ; chaîne vide s'il n'y en a pas. */
export function cleanProviderMessage(message: string | undefined | null, key?: string | null): string {
  if (!message) return "";
  const flat = scrubSecrets(message, key).replace(/\s+/g, " ").trim();
  return flat.length > PROVIDER_MESSAGE_MAX ? `${flat.slice(0, PROVIDER_MESSAGE_MAX)}…` : flat;
}

function withDetail(base: string, detail: string): string {
  return detail ? `${base} Détail du fournisseur : ${detail}` : base;
}

export interface HttpErrorInfo {
  /** Valeur de l'en-tête Retry-After (secondes ou date HTTP). */
  retryAfter?: string | null;
  providerMessage?: string | null;
  key?: string | null;
}

/** Délai conseillé en secondes à partir de l'en-tête Retry-After (nombre de secondes ou date HTTP). */
export function parseRetryAfter(value: string | null | undefined, nowMs: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.ceil(Number(trimmed));
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - nowMs) / 1000));
}

/** Traduit un statut HTTP du fournisseur en erreur française. */
export function aiErrorFromHttp(status: number, info: HttpErrorInfo = {}): AiError {
  const detail = cleanProviderMessage(info.providerMessage, info.key);
  if (status === 400) {
    return new AiError("bad_request", withDetail("Le fournisseur d'IA a refusé la requête (paramètres invalides).", detail), { status });
  }
  if (status === 401) {
    return new AiError("auth", "Le fournisseur d'IA a refusé la clé : vérifiez OPENROUTER_API_KEY dans le fichier .env du serveur.", { status });
  }
  if (status === 402) {
    return new AiError("credit", "Le crédit OpenRouter est épuisé : rechargez votre compte sur openrouter.ai, puis réessayez.", { status });
  }
  if (status === 403) {
    return new AiError("refused", withDetail("Le fournisseur d'IA a refusé la demande (modération du contenu).", detail), { status });
  }
  if (status === 408) {
    return new AiError("timeout", "Le fournisseur d'IA n'a pas répondu à temps : réessayez dans un instant.", { status });
  }
  if (status === 429) {
    const retryAfterSeconds = parseRetryAfter(info.retryAfter);
    const wait = retryAfterSeconds !== undefined ? ` Délai conseillé : ${retryAfterSeconds} s.` : "";
    return new AiError("rate_limited", `Le fournisseur d'IA limite le nombre de requêtes : réessayez dans quelques instants.${wait}`, {
      status,
      retryAfterSeconds,
    });
  }
  if (status >= 500) {
    return new AiError("server", "Le fournisseur d'IA est momentanément indisponible : réessayez dans quelques minutes.", { status });
  }
  return new AiError("bad_request", withDetail(`Réponse inattendue du fournisseur d'IA (statut ${status}).`, detail), { status });
}

/** Traduit une erreur reçue en cours de flux (`{"error":{code,message}}`). */
export function aiErrorFromStreamPayload(payload: unknown, key?: string | null): AiError {
  const err = (payload as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const rawCode = err?.code;
  const code = typeof rawCode === "number" ? rawCode : typeof rawCode === "string" && /^\d{3}$/.test(rawCode) ? Number(rawCode) : undefined;
  const message = typeof err?.message === "string" ? err.message : null;
  if (code !== undefined) return aiErrorFromHttp(code, { providerMessage: message, key });
  const detail = cleanProviderMessage(message, key);
  return new AiError("server", withDetail("Le fournisseur d'IA a interrompu la réponse en cours de route.", detail));
}
