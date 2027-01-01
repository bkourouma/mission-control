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
  | "no_results"
  | "engine_error"
  | "task_failed"
  | "network"
  | "timeout"
  | "unexpected"
  | "subscription"
  | "unknown";

/** Code DataForSEO « No Search Results. » : Google n'a renvoyé aucun résultat pour la requête (non réessayable). */
export const DATAFORSEO_NO_SEARCH_RESULTS_CODE = 40102;
/** Code DataForSEO « résultats partiels » : seules les pages lues sont rendues (et facturées) ; le relevé est exploitable, mais tronqué. */
export const DATAFORSEO_PARTIAL_RESULTS_CODE = 40106;

export class DataForSeoApiError extends Error {
  readonly code: DataForSeoErrorCode;
  readonly retryable: boolean;
  /** Statut HTTP ou code DataForSEO d'origine (nombres seulement, jamais de texte de l'API). */
  readonly httpStatus: number | null;
  readonly apiCode: number | null;
  /**
   * Texte d'état renvoyé par DataForSEO (`status_message`), NETTOYÉ par `sanitizeApiMessage` : pour le journal serveur
   * seulement, jamais affiché tel quel à l'écran. null si absent.
   */
  readonly apiStatusMessage: string | null;
  /** Champ de la requête mis en cause par DataForSEO (« location_code », « target1 »…), quand il est identifiable. */
  readonly invalidField: string | null;
  constructor(
    code: DataForSeoErrorCode,
    message: string,
    options: { retryable?: boolean; httpStatus?: number | null; apiCode?: number | null; apiStatusMessage?: string | null; invalidField?: string | null } = {},
  ) {
    super(message);
    this.name = "DataForSeoApiError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.httpStatus = options.httpStatus ?? null;
    this.apiCode = options.apiCode ?? null;
    this.apiStatusMessage = options.apiStatusMessage ?? null;
    this.invalidField = options.invalidField ?? null;
  }
}

/** Longueur maximale d'un texte d'état gardé pour le journal. */
const API_MESSAGE_MAX = 300;

/**
 * Nettoie un `status_message` DataForSEO avant de le journaliser : caractères de contrôle retirés, espaces repliés,
 * adresses électroniques, identifiants de tâche (UUID), identifiants dans les adresses web et longues chaînes
 * ressemblant à un jeton masqués, longueur bornée. null si vide.
 */
export function sanitizeApiMessage(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.replace(new RegExp("[\\u0000-\\u001f\\u007f]", "g"), " ");
  s = s.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/gi, (m) => m.replace(/\/\/[^\s/@]+@/, "//***@"));
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[adresse masquée]");
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[identifiant masqué]");
  s = s.replace(/\b(?=[A-Za-z0-9+/_=-]*\d)(?=[A-Za-z0-9+/_=-]*[A-Za-z])[A-Za-z0-9+/_=-]{24,}\b/g, "[jeton masqué]");
  s = s.replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > API_MESSAGE_MAX ? `${s.slice(0, API_MESSAGE_MAX - 1)}…` : s;
}

/** Nom de champ plausible (minuscules, chiffres, « _ », « . », « [] ») : seul ce format est repris à l'écran. */
const FIELD_NAME_RE = /^[a-z][a-z0-9_.[\]]{0,47}$/;

/**
 * Un mot extrait d'un texte d'état est-il bien un champ ? Oui s'il était entre guillemets (et a la forme d'un nom de
 * champ), ou s'il fait partie des champs connus (`FIELD_LABELS`). Sinon (« Check », « the »…) : null.
 */
function acceptField(raw: string | undefined, quoted: boolean): string | null {
  const field = raw?.toLowerCase() ?? "";
  if (!FIELD_NAME_RE.test(field)) return null;
  if (quoted) return field;
  return Object.prototype.hasOwnProperty.call(FIELD_LABELS, field) ? field : null;
}

/**
 * Champ mis en cause dans un `status_message` DataForSEO, lu JUSTE après « Invalid Field » ou dans la liste de
 * « Unknown Fields in POST Data » : « Invalid Field: 'location_code'. » → « location_code » ; « Unknown Fields in POST
 * Data: targets, intersection_mode. » → « targets ». Un mot non cité n'est retenu que s'il est un champ connu :
 * « Invalid Field. Check your request » → null. null si rien d'identifiable.
 */
export function invalidFieldFromMessage(message: string | null | undefined): string | null {
  if (typeof message !== "string") return null;
  const invalid = /invalid\s+fields?\s*[:\-–]?\s*(['"`])?([a-z][a-z0-9_.[\]]*)(['"`])?/i.exec(message);
  if (invalid) {
    const quoted = Boolean(invalid[1]) && invalid[1] === invalid[3];
    const field = acceptField(invalid[2], quoted);
    if (field) return field;
  }
  const unknown = /unknown\s+fields?\s+in\s+post\s+data[^:]*:\s*(.+)$/i.exec(message);
  if (unknown) {
    for (const part of unknown[1]!.split(",")) {
      const m = /^\s*(['"`])?([a-z][a-z0-9_.[\]]*)(['"`])?/i.exec(part);
      if (!m) continue;
      const field = acceptField(m[2], Boolean(m[1]) && m[1] === m[3]);
      if (field) return field;
    }
  }
  return null;
}

/** Libellé français des champs connus des requêtes DataForSEO. */
const FIELD_LABELS: Record<string, string> = {
  target: "domaine analysé",
  target1: "premier domaine comparé",
  target2: "second domaine comparé",
  targets: "domaines comparés",
  location_code: "lieu",
  location_name: "lieu",
  language_code: "langue",
  language_name: "langue",
  limit: "nombre de résultats demandés",
  offset: "décalage des résultats",
  order_by: "tri des résultats",
  filters: "filtres",
  item_types: "types de résultats",
  intersections: "mode de comparaison",
  intersection_mode: "mode de comparaison",
  keyword: "mot-clé",
  keywords: "mots-clés",
  depth: "profondeur",
  device: "appareil",
  os: "système de l'appareil",
  priority: "priorité",
};

/** Codes DataForSEO d'une requête refusée pour ses paramètres (annexe « Errors » de la documentation v3). */
const INVALID_PARAM_CODES = [40501, 40502, 40503, 40505, 40506, 40507];

const GENERIC_INVALID_PARAM = "DataForSEO a refusé un paramètre de la requête (mot-clé, lieu, langue ou profondeur invalide).";

/** Message français d'un paramètre refusé : nomme le champ quand il est connu, sinon la phrase générale. */
export function invalidParamMessage(field: string | null): string {
  if (!field) return GENERIC_INVALID_PARAM;
  const label = FIELD_LABELS[field];
  return label
    ? `DataForSEO a refusé le paramètre « ${field} » (${label}) de la requête.`
    : `DataForSEO a refusé le paramètre « ${field} » de la requête.`;
}

/** Détails d'une erreur DataForSEO pour le journal serveur (codes et texte d'état nettoyé, jamais d'identifiant). */
export function describeApiErrorForLog(err: DataForSeoApiError): Record<string, string | number | null> {
  return {
    code: err.code,
    httpStatus: err.httpStatus,
    apiCode: err.apiCode,
    apiStatusMessage: err.apiStatusMessage,
    invalidField: err.invalidField,
  };
}

/** Texte français affiché quand l'API Backlinks n'est pas souscrite (identique à SUBSCRIPTION_MISSING_MESSAGE de src/lib/seo/backlinks/types.ts). Seuls les appels Backlinks le portent (voir le client) : ailleurs, le texte est neutre. */
export const BACKLINKS_SUBSCRIPTION_TEXT =
  "L'API Backlinks de DataForSEO n'est pas activée sur votre compte. Activez-la sur app.dataforseo.com (page « Subscriptions »), puis relancez le relevé. Les données déjà enregistrées restent consultables.";

/**
 * Traduit un statut HTTP et/ou un code DataForSEO en erreur française.
 * `apiMessage` (texte d'état de l'API) n'est jamais cité à l'écran : il sert à détecter une souscription manquante et
 * le champ refusé (seul son nom, s'il a la forme d'un nom de champ, entre dans le message) ; sa version nettoyée est
 * gardée dans `apiStatusMessage` pour le journal.
 */
export function translateApiError(httpStatus?: number | null, apiCode?: number | null, apiMessage?: string | null): DataForSeoApiError {
  const meta = { httpStatus: httpStatus ?? null, apiCode: apiCode ?? null, apiStatusMessage: sanitizeApiMessage(apiMessage) };
  const is = (...codes: number[]) => codes.includes(apiCode ?? -1) || codes.includes(httpStatus ?? -1);
  if (is(40101)) {
    return new DataForSeoApiError("engine_error", "Google n'a pas répondu à DataForSEO pour ce relevé (erreur temporaire).", { ...meta, retryable: true });
  }
  if (is(40103)) {
    return new DataForSeoApiError("task_failed", "DataForSEO n'a pas réussi à exécuter ce relevé.", meta);
  }
  if (is(40100, 401)) {
    return new DataForSeoApiError("auth", "DataForSEO a refusé les identifiants : vérifiez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD (page « API Access » de votre compte DataForSEO).", meta);
  }
  if (is(DATAFORSEO_NO_SEARCH_RESULTS_CODE)) {
    return new DataForSeoApiError("no_results", "Google n'a renvoyé aucun résultat pour cette requête.", { ...meta, retryable: false });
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
  if (is(...INVALID_PARAM_CODES)) {
    const invalidField = invalidFieldFromMessage(apiMessage);
    return new DataForSeoApiError("invalid_param", invalidParamMessage(invalidField), { ...meta, invalidField });
  }
  if (is(40400, 40401, 40403, 404)) {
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
