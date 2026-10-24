/** Erreurs typées du client DataForSEO. Aucun message ne contient d'identifiant, de jeton ni d'identifiant de tâche. */

export class DataForSeoNotConfiguredError extends Error {
  constructor() {
    super(
      "Les identifiants DataForSEO ne sont pas renseignés : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier .env (identifiants API sur https://app.dataforseo.com/api-access), puis redémarrez le dashboard.",
    );
    this.name = "DataForSeoNotConfiguredError";
  }
}

export class DataForSeoCapReachedError extends Error {
  readonly spentUsd: number;
  readonly capUsd: number;
  readonly estimatedUsd: number;
  readonly month: string;
  constructor(info: { spentUsd: number; capUsd: number; estimatedUsd: number; month: string }) {
    super(
      `Le plafond mensuel DataForSEO est atteint (${info.spentUsd.toFixed(2)} $ dépensés sur ${info.capUsd.toFixed(2)} $ en ${info.month}) : aucun relevé n'est lancé avant le mois suivant.`,
    );
    this.name = "DataForSeoCapReachedError";
    this.spentUsd = info.spentUsd;
    this.capUsd = info.capUsd;
    this.estimatedUsd = info.estimatedUsd;
    this.month = info.month;
  }
}

export type DataForSeoErrorCode =
  | "auth"
  | "balance"
  | "rate_limit"
  | "unavailable"
  | "invalid_param"
  | "not_found"
  | "not_ready"
  | "network"
  | "timeout"
  | "unexpected"
  | "subscription"
  | "unknown";

export class DataForSeoApiError extends Error {
  readonly code: DataForSeoErrorCode;
  readonly retryable: boolean;
  /** Statut HTTP ou code DataForSEO d'origine (nombres seulement, jamais de texte de l'API). */
  readonly httpStatus: number | null;
  readonly apiCode: number | null;
  constructor(
    code: DataForSeoErrorCode,
    message: string,
    options: { retryable?: boolean; httpStatus?: number | null; apiCode?: number | null } = {},
  ) {
    super(message);
    this.name = "DataForSeoApiError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.httpStatus = options.httpStatus ?? null;
    this.apiCode = options.apiCode ?? null;
  }
}

/** Texte français affiché quand l'API Backlinks n'est pas souscrite (identique à SUBSCRIPTION_MISSING_MESSAGE de src/lib/seo/backlinks/types.ts). Seuls les appels Backlinks le portent (voir le client) : ailleurs, le texte est neutre. */
export const BACKLINKS_SUBSCRIPTION_TEXT =
  "L'API Backlinks de DataForSEO n'est pas activée sur votre compte. Activez-la sur app.dataforseo.com (page « Subscriptions »), puis relancez le relevé. Les données déjà enregistrées restent consultables.";

/**
 * Traduit un statut HTTP et/ou un code DataForSEO en erreur française.
 * `apiMessage` (texte d'état de l'API) sert UNIQUEMENT à détecter une souscription manquante : il n'est jamais cité.
 */
export function translateApiError(httpStatus?: number | null, apiCode?: number | null, apiMessage?: string | null): DataForSeoApiError {
  const meta = { httpStatus: httpStatus ?? null, apiCode: apiCode ?? null };
  const is = (...codes: number[]) => codes.includes(apiCode ?? -1) || codes.includes(httpStatus ?? -1);
  if (is(40100, 40101, 401)) {
    return new DataForSeoApiError("auth", "DataForSEO a refusé les identifiants : vérifiez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD (page « API Access » de votre compte DataForSEO).", meta);
  }
  if (is(40200, 402)) {
    return new DataForSeoApiError("balance", "Le solde du compte DataForSEO est insuffisant : rechargez-le sur app.dataforseo.com.", meta);
  }
  if (is(429, 40202)) {
    return new DataForSeoApiError("rate_limit", "DataForSEO limite le nombre de requêtes : réessayez dans quelques minutes.", { ...meta, retryable: true });
  }
  if (is(40204) || (typeof apiMessage === "string" && /subscriptions?/i.test(apiMessage))) {
    return new DataForSeoApiError("subscription", "Votre compte DataForSEO n'a pas accès à cette API : activez l'abonnement correspondant sur app.dataforseo.com (page « Subscriptions »).", meta);
  }
  if (is(40501)) {
    return new DataForSeoApiError("invalid_param", "DataForSEO a refusé un paramètre de la requête (mot-clé, lieu, langue ou profondeur invalide).", meta);
  }
  if (is(40400, 404)) {
    return new DataForSeoApiError("not_found", "DataForSEO ne trouve pas la ressource demandée (tâche expirée ou inconnue).", meta);
  }
  if (is(40601, 40602)) {
    return new DataForSeoApiError("not_ready", "Le relevé n'est pas encore prêt chez DataForSEO : réessayez plus tard.", { ...meta, retryable: true });
  }
  if ((httpStatus ?? 0) >= 500 || (apiCode ?? 0) >= 50000) {
    return new DataForSeoApiError("unavailable", "DataForSEO est momentanément indisponible : réessayez dans quelques minutes.", { ...meta, retryable: true });
  }
  return new DataForSeoApiError("unknown", "DataForSEO a répondu une erreur inattendue : réessayez plus tard.", meta);
}

export function unexpectedResponseError(): DataForSeoApiError {
  return new DataForSeoApiError("unexpected", "Réponse DataForSEO inattendue : le format reçu n'est pas celui attendu.");
}
