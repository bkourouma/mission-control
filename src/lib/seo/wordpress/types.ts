/**
 * Publication WordPress : types partagés (client REST, transport, service, routes, écrans).
 * Aucun identifiant n'apparaît dans ces types côté écran : seuls `WordPressConnectionDto.configured` et l'adresse sont exposés.
 */

/** Codes d'erreur stables du client WordPress (messages français dans `WordPressError.message`). */
export type WordPressErrorCode =
  | "INVALID_URL" // adresse illisible ou protocole refusé
  | "INSECURE_URL" // http hors localhost : refusé, les identifiants ne partent jamais en clair
  | "BLOCKED_ADDRESS" // l'hôte pointe vers une adresse non publique (SSRF)
  | "BAD_PORT"
  | "DNS"
  | "CONNECT"
  | "TIMEOUT"
  | "TLS"
  | "TOO_LARGE" // réponse plus grande que la borne
  | "REDIRECT" // l'adresse redirige : on ne suit jamais (les identifiants ne suivent pas)
  | "UNAUTHORIZED" // 401 : identifiants refusés
  | "FORBIDDEN" // 403 : droits insuffisants
  | "APP_PASSWORDS_DISABLED"
  | "REST_DISABLED" // API REST désactivée ou bloquée
  | "NOT_WORDPRESS" // la réponse n'est pas celle de WordPress
  | "NOT_FOUND" // ressource introuvable (catégorie, étiquette…)
  | "POST_GONE" // l'article envoyé précédemment n'existe plus (ou est à la corbeille)
  | "ALREADY_LIVE" // l'article est publié/planifié/privé dans WordPress : on n'y touche pas
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "BAD_RESPONSE" // réponse illisible ou inattendue
  | "INVALID_DATA"; // refus de WordPress sur les données envoyées (400)

export class WordPressError extends Error {
  readonly code: WordPressErrorCode;
  /** Statut HTTP de la réponse WordPress, le cas échéant. */
  readonly status?: number;
  constructor(code: WordPressErrorCode, message: string, status?: number) {
    super(message);
    this.name = "WordPressError";
    this.code = code;
    this.status = status;
  }
}

/* ───────────── Transport HTTP (injectable pour les tests) ───────────── */

export interface WpHttpRequest {
  method: "GET" | "POST";
  /** URL absolue (http ou https). */
  url: string;
  headers?: Record<string, string>;
  /** Corps déjà sérialisé (JSON). */
  body?: string;
  timeoutMs?: number;
  /** Taille maximale du corps de la réponse (octets, après décompression). */
  maxBytes?: number;
}

export interface WpHttpResponse {
  status: number;
  /** En-têtes en minuscules (sans `set-cookie`). */
  headers: Record<string, string>;
  /** Corps décodé en UTF-8, borné par `maxBytes`. */
  body: string;
}

/**
 * Envoie une requête HTTP. Ne suit JAMAIS les redirections (renvoie la réponse 3xx). Lève `WordPressError` pour tout échec réseau
 * ou toute violation de la garde (SSRF, http en clair avec identifiants, port, taille, délai).
 */
export interface WpTransport {
  send(req: WpHttpRequest): Promise<WpHttpResponse>;
}

/* ───────────── Données WordPress ───────────── */

export interface WpTerm {
  id: number;
  name: string;
  slug: string;
}

export interface WpConnectionTestResult {
  ok: true;
  /** Nom d'affichage de l'utilisateur WordPress connecté. */
  userName: string;
  /** Peut-il créer des articles ? (capacité `edit_posts`) */
  canEditPosts: boolean;
}

/** Données de l'article envoyé (déjà nettoyées). `status` n'y figure pas : toujours `draft` à la création, jamais modifié ensuite. */
export interface WpPostPayload {
  title: string;
  /** HTML nettoyé par `sanitizeEditorHtml`. */
  contentHtml: string;
  excerpt: string;
  categoryIds: number[];
  tagIds: number[];
  /** Adresse de l'article (slug) ; absente = WordPress la déduit du titre. Seul un slug valide est transmis. */
  slug?: string;
}

/** Extension de référencement détectée sur le site WordPress. */
export type WpSeoPlugin = "yoast" | "rank_math";

/** Titre SEO et méta-description à écrire dans l'extension de référencement. */
export interface WpSeoFields {
  title: string;
  description: string;
}

export interface WpPostResult {
  id: number;
  /** Statut tel que renvoyé par WordPress (« draft » après une création). */
  status: string;
  /** Lien public (ou d'aperçu) renvoyé par WordPress. */
  link: string;
  /** Écran de modification dans l'administration WordPress. */
  editUrl: string;
}

/* ───────────── Écrans et routes ───────────── */

/** Connexion d'un site, telle que l'écran la reçoit : jamais d'identifiant, seulement `configured`. */
export interface WordPressConnectionDto {
  configured: boolean;
  siteUrl: string | null;
  defaultCategoryId: number | null;
  /** Dernier test de connexion. */
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

/** Corps de `PUT /api/seo/{siteId}/wordpress`. */
export interface WordPressConnectionInput {
  siteUrl: string;
  /** Les deux ensemble ou aucun ; obligatoires à la première configuration et si l'adresse change. */
  username?: string;
  appPassword?: string;
  defaultCategoryId?: number | null;
}

/** Réponse de `POST /api/seo/{siteId}/wordpress/test`. */
export interface WordPressTestDto {
  ok: boolean;
  /** Message prêt à afficher (français). */
  message: string;
  userName?: string;
  canEditPosts?: boolean;
  /** Code d'erreur stable quand `ok` est faux. */
  code?: WordPressErrorCode;
}

/** Réponse de `GET /api/seo/{siteId}/wordpress/terms`. */
export interface WordPressTermsDto {
  categories: WpTerm[];
  tags: WpTerm[];
}

/** Dernier envoi d'un texte. */
export interface WordPressSendInfo {
  postId: number;
  editUrl: string | null;
  status: string | null;
  sentAt: string | null;
}

/** Réponse de `GET .../redaction/documents/{docId}/publier` : ce que l'écran doit savoir pour proposer l'envoi. */
export interface WordPressPublishStateDto {
  configured: boolean;
  /** Seuls les textes VALIDATED peuvent être envoyés. */
  canSend: boolean;
  /** Raison lisible quand `canSend` est faux. */
  reason: string | null;
  previous: WordPressSendInfo | null;
  defaultCategoryId: number | null;
  suggestedTitle: string;
  suggestedExcerpt: string;
  /** Adresse (slug) qui sera transmise ; `null` si le document n'en a pas (ou si elle est invalide). */
  slug: string | null;
  /** Le document a des données structurées (JSON-LD) valides : la case « Inclure » est utilisable. */
  hasStructuredData: boolean;
  /** Titre SEO et méta-description renseignés sur le document (transmis aux extensions Yoast / Rank Math si elles sont détectées). */
  hasSeoTitle: boolean;
  hasMetaDescription: boolean;
  /** La publication automatique WordPress est active sur ce site : les données structurées ne peuvent pas être ajoutées au contenu. */
  structuredDataBlockedByAutopublish: boolean;
}

/** Corps de `POST .../publier`. */
export interface WordPressPublishRequest {
  categoryIds: number[];
  tagIds: number[];
  /** Nouvelles étiquettes à créer par leur nom (créées si absentes). */
  newTags: string[];
  /** Extrait (méta description) ; peut être vide. */
  excerpt: string;
  /** Vrai : crée un nouvel article même si le précédent est enregistré (après « article introuvable »). */
  createNew?: boolean;
  /** Ajoute les données structurées (JSON-LD) du document à la fin du contenu. Défaut : non. */
  includeStructuredData?: boolean;
}

/** Résultat de l'écriture du titre SEO et de la méta-description dans Yoast SEO / Rank Math (jamais bloquant). */
export type WordPressSeoFieldsStatus = "accepted" | "refused" | "not_detected" | "nothing_to_send" | "error" | "not_requested";
/* « not_requested » : l'appelant n'a pas demandé l'écriture (chemin automatique) : aucune requête vers les extensions SEO n'a été faite. */

export interface WordPressSeoFieldsDto {
  plugin: WpSeoPlugin | null;
  status: WordPressSeoFieldsStatus;
  /** Message prêt à afficher (français). */
  message: string;
}

export interface WordPressPublishResultDto {
  postId: number;
  editUrl: string;
  status: string;
  sentAt: string;
  /** Vrai : l'article existant a été mis à jour ; faux : un nouvel article a été créé. */
  updated: boolean;
  /** Adresse (slug) transmise avec l'article ; `null` si aucune. */
  slug: string | null;
  /** Les données structurées ont été ajoutées au contenu envoyé. */
  structuredDataIncluded: boolean;
  /** Titre SEO et méta-description : l'envoi réussit même si cette étape échoue. */
  seoFields: WordPressSeoFieldsDto;
}

/* ───────────── Bornes ───────────── */

export const WP_LIMITS = {
  titleMax: 200,
  excerptMax: 300,
  contentMaxChars: 500_000,
  categoriesMax: 20,
  tagsMax: 30,
  newTagNameMax: 60,
  usernameMax: 120,
  appPasswordMax: 200,
  siteUrlMax: 300,
  /** Éléments par page demandés pour les listes de catégories et d'étiquettes. */
  termsPerPage: 100,
  requestTimeoutMs: 15_000,
  maxResponseBytes: 2 * 1024 * 1024,
} as const;
