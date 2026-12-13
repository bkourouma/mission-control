/**
 * Contrat partagé de la discussion avec le superviseur SEO (« chat »). Types, constantes et libellés seulement : aucune logique
 * serveur, aucune lecture d'environnement à l'import. Le moteur IA (lot 1), les outils (lots 2 à 4) et l'écran (lot 5) en dépendent.
 *
 * Les valeurs énumérées sont stockées en texte dans la base (convention du module SEO, comme `SeoCentreExecution.status`) ;
 * leurs listes vivent ici. Voir `README.md` de ce dossier pour le mode d'emploi des outils.
 *
 * Vocabulaire :
 * - une CONVERSATION (`SeoChatConversation`) contient des MESSAGES (`SeoChatMessage`) ;
 * - un message de l'assistant peut contenir des APPELS D'OUTILS (`SeoChatToolCall`) : ce que le modèle lit ou écrit.
 *   Cette table sert aussi de journal d'audit (« ce que l'IA a lu et écrit »).
 */

// ── Modèle IA ─────────────────────────────────────────────────

/**
 * Modèle de la discussion par défaut (identifiant OpenRouter). HYPOTHÈSE MÉTIER H1, en attente de réponse : Claude Sonnet 5.5,
 * vérifié le 2026-12-12 dans `https://openrouter.ai/api/v1/models` (2,00 $ / 10,00 $ par million de jetons d'entrée / sortie,
 * 0,10 $ en cache, 1 000 000 de jetons de contexte, appels d'outils pris en charge). Pour en changer : cette constante, ou la
 * variable `SEO_CHAT_MODEL` sur le serveur (sans modifier le code). Le tarif du modèle doit figurer dans `MODEL_PRICES`
 * (`src/lib/seo/ai/pricing.ts`) : un modèle inconnu est facturé au tarif le plus élevé connu, par prudence.
 */
export const DEFAULT_CHAT_MODEL = "anthropic/claude-sonnet-5.5";

/** Variable d'environnement qui remplace `DEFAULT_CHAT_MODEL` (facultative). */
export const CHAT_MODEL_ENV = "SEO_CHAT_MODEL";

/**
 * Modèle de la discussion : `SEO_CHAT_MODEL` si renseignée (non vide), sinon `DEFAULT_CHAT_MODEL`. Lue À CHAQUE APPEL, jamais à
 * l'import ; l'environnement est injectable pour les tests.
 */
export function chatModel(env: Record<string, string | undefined> = process.env): string {
  return env[CHAT_MODEL_ENV]?.trim() || DEFAULT_CHAT_MODEL;
}

/**
 * Plafond mensuel de dépense de la discussion, en dollars, quand `SeoAiSettings.chatMonthlyCapUsd` est vide. HYPOTHÈSE MÉTIER H2,
 * en attente de réponse. UNE SEULE constante à changer : la base ne fige aucune valeur (colonne nulle = cette valeur).
 * La dépense du chat est comptée par l'usage IA `chat` (`SeoAiSpend.usage`) ; le plafond global `monthlyCapUsd` s'applique en plus.
 */
export const DEFAULT_CHAT_MONTHLY_CAP_USD = 10;

/** Plafond maximal accepté pour le réglage du chat (garde-fou contre une saisie aberrante). */
export const MAX_CHAT_MONTHLY_CAP_USD = 1000;

// ── Limites ───────────────────────────────────────────────────

export const CHAT_LIMITS = {
  /** Taille maximale d'un message de l'utilisateur, en caractères (refus au-delà, jamais de troncature silencieuse). */
  userMessageMaxChars: 8_000,
  /** Taille maximale du texte d'une réponse de l'assistant conservé en base, en caractères. */
  assistantMessageMaxChars: 60_000,
  /** Taille maximale d'un résultat d'outil renvoyé au modèle (et conservé), en caractères, après masquage. */
  toolResultMaxChars: 12_000,
  /** Taille maximale des entrées d'un appel d'outil conservées (JSON sérialisé), en caractères. */
  toolInputMaxChars: 16_000,
  /** Taille maximale du résumé lisible d'un appel d'outil, en caractères. */
  toolSummaryMaxChars: 400,
  /** Taille maximale d'un message d'erreur conservé, en caractères. */
  errorMessageMaxChars: 500,
  /** Nombre maximal de tours d'outils (appel du modèle, outils, nouvel appel) pour une seule réponse : garde-fou contre une boucle. */
  maxToolRounds: 8,
  /** Nombre maximal d'appels d'outils demandés par le modèle dans un même tour. */
  maxToolCallsPerRound: 8,
  /** Nombre maximal de messages de l'historique envoyés au modèle (les plus récents). */
  historyMaxMessages: 40,
  /** Taille maximale du titre d'une conversation, en caractères. */
  titleMaxChars: 120,
  /** Délai après lequel une demande de confirmation non traitée expire, en millisecondes (24 h). */
  confirmationTtlMs: 24 * 3_600_000,
} as const;

/** Titre d'une conversation avant que le premier message ne lui en donne un. */
export const DEFAULT_CHAT_TITLE = "Nouvelle discussion";

// ── Rôles ─────────────────────────────────────────────────────

export const CHAT_ROLES = ["UTILISATEUR", "ASSISTANT"] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

export const CHAT_ROLE_LABELS: Record<ChatRole, string> = { UTILISATEUR: "Vous", ASSISTANT: "Superviseur" };

/** Rôle au format de l'API OpenAI / OpenRouter (champ `role` d'un message). */
export const CHAT_API_ROLES: Record<ChatRole, "user" | "assistant"> = { UTILISATEUR: "user", ASSISTANT: "assistant" };

// ── Statuts d'un message ──────────────────────────────────────

/**
 * - `EN_COURS` : réponse en cours d'écriture (le flux est ouvert) ;
 * - `TERMINE` : message complet ;
 * - `INTERROMPU` : arrêté par l'utilisateur ou coupure de connexion ; le texte déjà reçu est conservé ;
 * - `ERREUR` : échec (voir `errorMessage`).
 */
export const CHAT_MESSAGE_STATUSES = ["EN_COURS", "TERMINE", "INTERROMPU", "ERREUR"] as const;
export type ChatMessageStatus = (typeof CHAT_MESSAGE_STATUSES)[number];

export const CHAT_MESSAGE_STATUS_LABELS: Record<ChatMessageStatus, string> = {
  EN_COURS: "En cours",
  TERMINE: "Terminé",
  INTERROMPU: "Interrompu",
  ERREUR: "En erreur",
};

// ── Genre d'un outil ──────────────────────────────────────────

/** `LECTURE` : ne modifie rien. `ECRITURE` : crée, modifie ou déclenche quelque chose (politique de confirmation obligatoire). */
export const CHAT_TOOL_KINDS = ["LECTURE", "ECRITURE"] as const;
export type ChatToolKind = (typeof CHAT_TOOL_KINDS)[number];

export const CHAT_TOOL_KIND_LABELS: Record<ChatToolKind, string> = { LECTURE: "Lecture", ECRITURE: "Écriture" };

// ── Statuts d'un appel d'outil ────────────────────────────────

/**
 * Cycle de vie (transitions gardées par `store.ts`, voir `CHAT_TOOL_CALL_TRANSITIONS`) :
 *
 *   lecture, ou écriture sans confirmation :  EN_COURS -> REUSSI | ECHOUE
 *   écriture à confirmer :  A_CONFIRMER -> CONFIRME -> EN_COURS -> REUSSI | ECHOUE
 *                           A_CONFIRMER -> REFUSE      (l'utilisateur refuse)
 *                           A_CONFIRMER -> EXPIRE      (aucune réponse dans `confirmationTtlMs`)
 *                           A_CONFIRMER -> ECHOUE      (refus technique avant toute exécution)
 *
 * Les statuts `REUSSI`, `ECHOUE`, `REFUSE` et `EXPIRE` sont FINAUX : plus aucune transition. `CONFIRME` est posé par UNE seule
 * confirmation (verrou optimiste) ; une seconde confirmation simultanée est rejetée.
 */
export const CHAT_TOOL_CALL_STATUSES = ["A_CONFIRMER", "CONFIRME", "REFUSE", "EN_COURS", "REUSSI", "ECHOUE", "EXPIRE"] as const;
export type ChatToolCallStatus = (typeof CHAT_TOOL_CALL_STATUSES)[number];

export const CHAT_TOOL_CALL_STATUS_LABELS: Record<ChatToolCallStatus, string> = {
  A_CONFIRMER: "À confirmer",
  CONFIRME: "Confirmé",
  REFUSE: "Refusé",
  EN_COURS: "En cours",
  REUSSI: "Réussi",
  ECHOUE: "Échoué",
  EXPIRE: "Expiré",
};

/** Statuts finaux d'un appel d'outil. */
export const CHAT_TOOL_CALL_FINAL_STATUSES: readonly ChatToolCallStatus[] = ["REFUSE", "REUSSI", "ECHOUE", "EXPIRE"];

/** Transitions autorisées d'un statut vers les suivants (source unique, utilisée par `store.ts`). */
export const CHAT_TOOL_CALL_TRANSITIONS: Record<ChatToolCallStatus, readonly ChatToolCallStatus[]> = {
  A_CONFIRMER: ["CONFIRME", "REFUSE", "EXPIRE", "ECHOUE"],
  CONFIRME: ["EN_COURS", "ECHOUE"],
  EN_COURS: ["REUSSI", "ECHOUE"],
  REFUSE: [],
  REUSSI: [],
  ECHOUE: [],
  EXPIRE: [],
};

// ── Codes d'erreur d'un outil ─────────────────────────────────

/**
 * Codes d'un refus ou d'un échec d'outil (jamais d'exception pour un refus métier). Ils sont rendus au modèle avec un message
 * français lisible, pour qu'il explique la situation à l'utilisateur.
 */
export const CHAT_TOOL_ERROR_CODES = [
  "ENTREES_INVALIDES", // les entrées envoyées par le modèle ne respectent pas le schéma
  "ENTREE_SECRETE", // les entrées contenaient quelque chose qui ressemble à un secret : refusé, jamais stocké ni exécuté
  "ENTREE_TROP_GRANDE", // entrées trop volumineuses pour être conservées
  "OUTIL_INCONNU", // nom d'outil qui n'existe pas
  "OUTIL_NON_CHARGE", // l'outil existe mais son groupe n'est pas chargé dans cette conversation (appeler charger_outils)
  "NON_AUTORISE", // l'outil ne peut pas agir sur ce site / cet objet
  "INTROUVABLE", // l'objet visé n'existe pas
  "DEVIS_REQUIS", // action payante sans devis confirmé
  "PLAFOND", // coût supérieur au plafond confirmé, ou plafond mensuel du chat atteint
  "DEJA_EN_COURS", // une exécution identique est déjà en cours
  "INDISPONIBLE", // fonctionnalité non configurée ou site sans la donnée requise
  "REFUSE_PAR_UTILISATEUR", // l'utilisateur a refusé la confirmation
  "EXPIRE", // la confirmation a expiré
  "ERREUR", // échec inattendu (le détail technique reste dans les journaux du serveur)
] as const;
export type ChatToolErrorCode = (typeof CHAT_TOOL_ERROR_CODES)[number];

// ── Données ───────────────────────────────────────────────────

/** Une conversation, telle que lue par le store (dates en objets Date). */
export interface ChatConversation {
  id: string;
  title: string;
  siteId: string | null;
  archivedAt: Date | null;
  lastMessageAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Un message du fil. */
export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatRole;
  content: string;
  status: ChatMessageStatus;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  errorMessage: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

/** Un appel d'outil journalisé. `inputs` = entrées validées ET masquées (jamais de secret), celles que le serveur exécute. */
export interface ChatToolCall {
  id: string;
  messageId: string;
  conversationId: string;
  /** Identifiant d'appel fourni par le modèle (`tool_call_id`) ; sert à lui renvoyer le résultat. */
  callId: string;
  rank: number;
  toolName: string;
  kind: ChatToolKind;
  inputs: unknown;
  summary: string;
  status: ChatToolCallStatus;
  /** Résultat borné et masqué, tel que renvoyé au modèle (texte). */
  result: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  estimatedCostUsd: number | null;
  confirmedCostCapUsd: number | null;
  actualCostUsd: number | null;
  siteId: string | null;
  createdAt: Date;
  confirmedAt: Date | null;
  finishedAt: Date | null;
}

/** Message d'une page d'historique envoyé au modèle (format interne ; le lot 1 le convertit au format de l'API). */
export interface ChatHistoryMessage {
  role: ChatRole;
  content: string;
  /** Appels d'outils de ce message (assistant seulement), dans l'ordre, avec leur résultat si l'appel est terminé. */
  toolCalls: ChatToolCall[];
}

/** Conversation de la liste (`GET …/chat/conversations`) : `awaitingConfirmation` vrai si au moins un appel `A_CONFIRMER` non périmé l'attend. */
export interface ChatConversationListe extends ChatConversation {
  awaitingConfirmation: boolean;
}

/** Appel d'outil rendu par `GET …/chat/conversations/[id]` : libellé français de l'outil (nom technique si l'outil n'existe plus). */
export interface ChatToolCallAvecLibelle extends ChatToolCall {
  label: string;
}
