/**
 * Types partagés du moteur du chat avec le superviseur SEO (lot 1) : format de l'API du modèle, port IA, port budget, erreurs
 * du moteur. Types et constantes seulement : aucune logique, aucune lecture d'environnement. Les modules qui les implémentent :
 * `@/lib/seo/ai/outils-client` (port IA), `./budget`, `./contexte`, `./historique-api`, `./moteur`.
 */
import type { OutilApi, OutilChat } from "./outils/contrat";

// ── Format de l'API (OpenAI / OpenRouter) ─────────────────────

export interface AppelOutilApi {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type MessageApi =
  | { role: "user"; content: string }
  /** `reasoning_details` : à renvoyer tels quels au tour suivant d'une MÊME réponse (raisonnement chiffré des modèles Claude). */
  | { role: "assistant"; content: string | null; tool_calls?: AppelOutilApi[]; reasoning_details?: unknown[] }
  | { role: "tool"; tool_call_id: string; content: string };

// ── Port IA ───────────────────────────────────────────────────

/** Bloc du message `system` : les blocs `stable` (cachés par le fournisseur) viennent en tête, sans valeur variable. */
export interface BlocSysteme {
  texte: string;
  stable: boolean;
}

export interface RequeteModele {
  /** Identifiant OpenRouter (`chatModel()`). */
  modele: string;
  systeme: readonly BlocSysteme[];
  messages: readonly MessageApi[];
  /** Outils proposés (`outilsPourApi`) ; vide = aucun outil. */
  outils: readonly OutilApi[];
  /** Vrai : le modèle doit conclure sans outil (`tool_choice: "none"`) : limite de tours atteinte. */
  sansOutil: boolean;
  /** Plafond de jetons de sortie (raisonnement compris) ; `CHAT_MAX_JETONS_SORTIE` par défaut. */
  maxJetonsSortie?: number;
  siteId?: string | null;
  signal?: AbortSignal;
}

/** Appel d'outil demandé par le modèle, assemblé à partir des fragments du flux. `arguments` = JSON brut (peut être invalide). */
export interface AppelOutilModele {
  id: string;
  nom: string;
  arguments: string;
}

export interface UsageModele {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
}

export interface ResultatModele {
  texte: string;
  appelsOutils: AppelOutilModele[];
  /** `stop`, `tool_calls`, `length`… ; nul si le fournisseur n'en a pas envoyé. */
  finishReason: string | null;
  /** Vrai si la sortie a atteint la limite de jetons. */
  tronque: boolean;
  usage: UsageModele;
  model: string;
  /** Raisonnement chiffré à renvoyer avec le message de l'assistant si des outils sont appelés (nul sinon). */
  raisonnementDetails: unknown[] | null;
}

/** Flux d'un appel au modèle : on itère sur les fragments de TEXTE ; `result()` donne le bilan une fois le flux terminé. */
export interface FluxModele extends AsyncIterable<string> {
  result(): Promise<ResultatModele>;
}

/**
 * Port IA du moteur (injectable dans les tests). L'implémentation réelle (`creerPortIaOpenRouter`) vérifie la clé, le plafond
 * global, enregistre la dépense réelle de CHAQUE appel sous l'usage `chat` (même un flux interrompu) et lève `AiError`
 * (`@/lib/seo/ai/errors`) : à l'itération pour une erreur d'envoi ou de flux, à `result()` aussi.
 */
export interface PortIa {
  etat(): { configure: boolean; modele: string };
  flux(requete: RequeteModele): FluxModele;
}

// ── Registre d'outils ─────────────────────────────────────────

/**
 * Ce que le moteur utilise du registre (injectable). Réel : `trouverOutil`, `groupeDe` et `outilsPourApi` de `outils/registre.ts`.
 * `trouver` et `groupeDe` portent sur le registre COMPLET (indépendants des groupes chargés) ; `pourApi` ne renvoie que les
 * définitions des groupes demandés (noyau compris), triées par nom.
 */
export interface RegistreOutils {
  trouver(nom: string): OutilChat | undefined;
  /** Groupe de chargement de l'outil (`outils/groupes.ts`), ou `undefined` s'il est inconnu. */
  groupeDe(nom: string): string | undefined;
  /** Définitions envoyées au modèle pour cet ensemble de groupes chargés (le noyau est toujours inclus). */
  pourApi(groupes: ReadonlySet<string>): readonly OutilApi[];
}

// ── Budget ────────────────────────────────────────────────────

export interface EtatBudgetChat {
  /** Dépense du mois (UTC) de l'usage `chat`, en dollars. */
  depenseMoisUsd: number;
  /** Plafond mensuel du chat (réglage, 10 $ par défaut). */
  plafondUsd: number;
  /** Vrai si le plafond du chat OU le plafond IA global est atteint. */
  plafondAtteint: boolean;
  /** Dépense IA globale du mois, tous usages. */
  depenseGlobaleUsd: number;
  /** Plafond IA global du mois. */
  plafondGlobalUsd: number;
}

export interface VerdictBudget {
  ok: boolean;
  /** Plafond en cause quand `ok` est faux. */
  raison: "CHAT" | "GLOBAL" | null;
  /** Message français pour l'utilisateur quand `ok` est faux. */
  message: string | null;
  etat: EtatBudgetChat;
}

export interface PortBudget {
  etat(): Promise<EtatBudgetChat>;
  /** Refuse si `dépense + coût maximal estimé de l'appel` dépasse le plafond du chat ou le plafond global. */
  verifier(coutMaxEstimeUsd: number): Promise<VerdictBudget>;
}

// ── Erreurs du moteur (avant l'ouverture du flux) ─────────────

export type CodeErreurMoteur =
  | "MESSAGE_INVALIDE" // 400 : vide, trop long
  | "PLAFOND_ATTEINT" // 402
  | "CONVERSATION_INTROUVABLE" // 404
  | "APPEL_INTROUVABLE" // 404
  | "REPONSE_EN_COURS" // 409 : une réponse s'écrit déjà dans ce fil
  | "CONVERSATION_ARCHIVEE" // 409 : désarchiver d'abord
  | "APPEL_DEJA_TRAITE" // 409 : confirmé, refusé ou exécuté
  | "APPEL_EXPIRE" // 410 : délai de confirmation dépassé
  | "IA_NON_CONFIGUREE"; // 503

export const STATUT_HTTP_ERREUR_MOTEUR: Record<CodeErreurMoteur, 400 | 402 | 404 | 409 | 410 | 503> = {
  MESSAGE_INVALIDE: 400,
  PLAFOND_ATTEINT: 402,
  CONVERSATION_INTROUVABLE: 404,
  APPEL_INTROUVABLE: 404,
  REPONSE_EN_COURS: 409,
  CONVERSATION_ARCHIVEE: 409,
  APPEL_DEJA_TRAITE: 409,
  APPEL_EXPIRE: 410,
  IA_NON_CONFIGUREE: 503,
};

export class ErreurMoteur extends Error {
  readonly code: CodeErreurMoteur;
  readonly status: 400 | 402 | 404 | 409 | 410 | 503;
  constructor(code: CodeErreurMoteur, message: string) {
    super(message);
    this.name = "ErreurMoteur";
    this.code = code;
    this.status = STATUT_HTTP_ERREUR_MOTEUR[code];
  }
}

// ── Constantes du moteur ──────────────────────────────────────

/** Plafond de jetons de sortie d'un appel au modèle (raisonnement compris : il compte dans `max_tokens`). */
export const CHAT_MAX_JETONS_SORTIE = 8_000;

/**
 * Mode `strict` des outils envoyés à l'API (`function.strict`). Mettre à `false` si un fournisseur refuse (HTTP 400) les schémas
 * stricts : les entrées sont de toute façon revalidées par zod côté serveur. Lue à l'appel de `schemaOutilApi`.
 */
export const OUTILS_MODE_STRICT = true;

/** Variable d'environnement qui remplace l'adresse de l'API (`https://openrouter.ai/api/v1`) : RÉSERVÉE AUX ESSAIS. */
export const OPENROUTER_BASE_URL_ENV = "OPENROUTER_BASE_URL";
