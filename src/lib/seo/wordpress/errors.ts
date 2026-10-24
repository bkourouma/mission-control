/**
 * Traduction des réponses d'erreur WordPress en erreurs françaises claires.
 * Le contenu renvoyé par WordPress est une donnée non fiable : il n'est inséré qu'après nettoyage (balises retirées, 200 caractères,
 * aucune URL). Ce module ne reçoit ni n'insère jamais d'identifiant, de mot de passe ou d'en-tête d'autorisation.
 */
import { WordPressError, type WpHttpResponse } from "./types";

export type WpErrorAction = "test" | "terms" | "create" | "read" | "update" | "createTag";

const DETAIL_MAX = 200;

/** Nettoie un texte venant de WordPress : balises HTML retirées, URL retirées, espaces compactés, 200 caractères maximum. */
export function cleanWpDetail(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let s = raw.replace(/<[^>]*>/g, " ");
  s = s.replace(/https?:\/\/\S+/gi, "[adresse]");
  s = s.replace(/[\u0000-\u001f\u007f]+/g, " ");
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > DETAIL_MAX) s = `${s.slice(0, DETAIL_MAX - 1).trimEnd()}…`;
  return s;
}

export interface ParsedWpErrorBody {
  /** Le corps est un objet JSON. */
  isJson: boolean;
  code: string | null;
  message: string;
  /** Contenu brut du `data` JSON (pour `term_exists`, par exemple). */
  data: Record<string, unknown> | null;
}

export function parseWpErrorBody(body: string): ParsedWpErrorBody {
  const empty: ParsedWpErrorBody = { isJson: false, code: null, message: "", data: null };
  if (typeof body !== "string" || body.trim() === "") return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return empty;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
  const o = parsed as Record<string, unknown>;
  const data = o.data !== null && typeof o.data === "object" && !Array.isArray(o.data) ? (o.data as Record<string, unknown>) : null;
  return {
    isJson: true,
    code: typeof o.code === "string" ? o.code.slice(0, 100) : null,
    message: cleanWpDetail(o.message),
    data,
  };
}

function withDetail(base: string, detail: string): string {
  return detail ? `${base} Détail transmis par WordPress : « ${detail} ».` : base;
}

function redirectHost(location: string | undefined): string {
  if (!location) return "une autre adresse";
  try {
    const u = new URL(location);
    if (u.hostname) return u.host;
  } catch {
    /* adresse relative ou illisible */
  }
  return "une autre adresse du site";
}

const REST_DISABLED_MESSAGE =
  "L'API REST est introuvable ou bloquée à cette adresse : adresse du site fausse, ou API REST désactivée (extension de sécurité, hébergeur).";

const REST_BLOCKED_CODES = new Set(["rest_login_required", "rest_cannot_access", "rest_disabled", "rest_not_logged_in"]);

export function wpErrorFromResponse(res: WpHttpResponse, ctx: { action: WpErrorAction }): WordPressError {
  const status = res.status;
  const body = parseWpErrorBody(res.body);
  const code = body.code;

  if (status >= 300 && status < 400) {
    return new WordPressError(
      "REDIRECT",
      `L'adresse redirige vers ${redirectHost(res.headers?.location)}. Saisissez l'adresse définitive du site (souvent avec https:// ou sans/avec www).`,
      status,
    );
  }

  if (code === "application_passwords_disabled" || code === "application_passwords_disabled_for_user") {
    return new WordPressError(
      "APP_PASSWORDS_DISABLED",
      "Les mots de passe d'application sont désactivés sur ce site WordPress. Activez-les (extension de sécurité, réglage de l'hébergeur ou HTTPS manquant) puis recommencez.",
      status,
    );
  }

  if (code !== null && REST_BLOCKED_CODES.has(code) && (status === 401 || status === 403)) {
    return new WordPressError("REST_DISABLED", withDetail(REST_DISABLED_MESSAGE, body.message), status);
  }

  if (status === 401) {
    return new WordPressError(
      "UNAUTHORIZED",
      "Identifiants refusés par WordPress : vérifiez l'utilisateur et le mot de passe d'application (et non le mot de passe de connexion). Certains hébergeurs suppriment l'en-tête d'autorisation : dans ce cas contactez-les.",
      status,
    );
  }

  if (status === 403) {
    if (ctx.action === "createTag") {
      return new WordPressError("FORBIDDEN", "Création d'étiquettes non autorisée pour ce compte WordPress.", status);
    }
    return new WordPressError(
      "FORBIDDEN",
      "Droits insuffisants : le compte WordPress doit avoir le rôle Auteur ou supérieur pour créer des articles.",
      status,
    );
  }

  if (status === 404) {
    if (body.isJson && code === "rest_post_invalid_id") {
      return new WordPressError("POST_GONE", "Cet article n'existe plus dans WordPress.", status);
    }
    if (!body.isJson || code === "rest_no_route") {
      return new WordPressError("REST_DISABLED", REST_DISABLED_MESSAGE, status);
    }
    return new WordPressError("NOT_FOUND", withDetail("Élément introuvable dans WordPress.", body.message), status);
  }

  if (status === 400) {
    return new WordPressError("INVALID_DATA", withDetail("WordPress a refusé les données envoyées.", body.message), status);
  }

  if (status === 429) {
    return new WordPressError("RATE_LIMITED", "WordPress (ou son hébergeur) limite le nombre de requêtes. Patientez quelques minutes puis recommencez.", status);
  }

  if (status >= 500 && status < 600) {
    return new WordPressError("SERVER_ERROR", withDetail("Le serveur WordPress a rencontré une erreur. Recommencez plus tard.", body.message), status);
  }

  return new WordPressError("BAD_RESPONSE", `Réponse inattendue de WordPress (code HTTP ${status}).`, status);
}

/** Message affichable pour toute erreur. */
export function wpErrorUserMessage(err: unknown): string {
  if (err instanceof WordPressError) return err.message;
  return "Erreur inattendue lors de l'échange avec WordPress.";
}
