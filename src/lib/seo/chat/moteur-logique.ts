/**
 * Logique PURE du moteur du chat avec le superviseur SEO (lot 1) : constantes, traduction des erreurs en événements du flux,
 * identifiants d'appels, messages de l'API construits en mémoire. Aucune entrée-sortie, aucune lecture d'environnement.
 * L'orchestration (base, modèle, outils, verrous) est dans `./moteur`.
 */
import { AiError } from "@/lib/seo/ai/errors";
import type { AiErrorCode } from "@/lib/seo/ai/types";
import { messageSur } from "./masquage";
import { ErreurMoteur, type AppelOutilApi, type AppelOutilModele, type MessageApi } from "./moteur-types";
import { ErreurStoreChat } from "./store";
import { CHAT_TOOL_ERROR_CODES, type ChatToolCallStatus, type ChatToolErrorCode } from "./types";

// ── Constantes ────────────────────────────────────────────────

/** Une réponse `EN_COURS` plus vieille que ce délai est un ORPHELIN (serveur arrêté) : elle ne bloque plus le fil. */
export const ORPHELIN_DELAI_MS = 10 * 60_000;

/** Intervalle minimal entre deux écritures du texte partiel d'une réponse (la base SQLite est partagée avec le worker). */
export const PERSISTANCE_TEXTE_MS = 500;

/**
 * Attente maximale, par une reprise après confirmation, de la fin du flux qui écrit ENCORE le message d'origine (l'utilisateur a
 * répondu à la carte pendant que le modèle annonçait la confirmation). Au-delà, pas de reprise (la réponse reste consultable).
 */
export const ATTENTE_VERROU_REPRISE_MS = 120_000;

/** Séparateur inséré entre le texte de deux tours d'une même réponse. */
export const SEPARATEUR_TOURS = "\n\n";

/** Phrase de repli quand la limite de tours d'outils est atteinte sans texte de conclusion. */
export const MESSAGE_LIMITE_TOURS = "Je n'ai pas pu conclure : la limite de tours d'outils est atteinte.";

/** Refus renvoyé au modèle pour chaque appel au-delà de `CHAT_LIMITS.maxToolCallsPerRound`. */
export const MESSAGE_TROP_D_APPELS = "Trop d'appels d'outils dans le même tour : réessayez avec moins d'appels.";

/** Message d'une exception inattendue (le détail ne va que dans `console.error`). */
export const MESSAGE_ERREUR_INTERNE = "Erreur interne du serveur.";

/** Message par défaut d'un plafond atteint quand le verdict n'en porte pas. */
export const MESSAGE_PLAFOND = "Le plafond de dépense du chat est atteint pour ce mois.";

/** Messages des erreurs du moteur (avant ou pendant le flux). */
export const MESSAGES_MOTEUR = {
  MESSAGE_VIDE: "Le message est vide.",
  MESSAGE_TROP_LONG: (max: number) => `Le message dépasse ${max} caractères.`,
  CONVERSATION_INTROUVABLE: "Cette conversation n'existe pas.",
  CONVERSATION_ARCHIVEE: "Cette conversation est archivée : désarchivez-la pour continuer.",
  IA_NON_CONFIGUREE: "L'IA n'est pas configurée sur le serveur (clé ANTHROPIC_API_KEY ou OPENROUTER_API_KEY absente).",
  REPONSE_EN_COURS: "Une réponse est déjà en cours d'écriture dans cette conversation : attendez sa fin ou arrêtez-la.",
  APPEL_INTROUVABLE: "Cette demande d'action n'existe pas.",
  APPEL_EXPIRE: "Cette demande de confirmation a expiré : l'action n'a pas été exécutée.",
  APPEL_DEJA_TRAITE: "Cette demande a déjà été traitée.",
  ACTION_REFUSEE: "Action refusée",
  EXECUTION_INTERROMPUE: "L'exécution de l'outil s'est arrêtée avant d'avoir rendu un résultat.",
  APPEL_DEJA_ENREGISTRE: "Cet appel a déjà été traité.",
} as const;

/** Statuts d'un appel qui attendent encore quelque chose (confirmation, exécution) : pas de reprise tant qu'il en reste. */
export const STATUTS_APPEL_NON_RESOLUS: readonly ChatToolCallStatus[] = ["A_CONFIRMER", "CONFIRME", "EN_COURS"];

// ── Erreurs du flux ───────────────────────────────────────────

/** Charge d'un événement `error` du flux. */
export interface ErreurFlux {
  error: string;
  status: number;
  code: string;
}

/**
 * Code et statut HTTP d'un événement `error` selon le code de l'`AiError` :
 * - `cap_reached` : 402 `PLAFOND_ATTEINT` (plafond IA global ou du chat) ;
 * - `not_configured` : 503 `IA_NON_CONFIGUREE` ;
 * - `auth` : 502 `IA_CLE_REFUSEE` (clé du SERVEUR refusée par le fournisseur : pas une erreur d'authentification de l'utilisateur) ;
 * - `credit` : 402 `IA_CREDIT_EPUISE` (crédit du fournisseur (Anthropic ou OpenRouter) épuisé : paiement requis) ;
 * - `rate_limited` : 429 `IA_LIMITE_REQUETES` ; `timeout` : 504 `IA_DELAI_DEPASSE` ;
 * - autres (`server`, `network`, `bad_request`, `refused`, `invalid_output`) : 502 `ERREUR_IA` ;
 * - `aborted` : traité comme une interruption par le moteur (jamais d'événement `error`) ; 499 `INTERROMPU` par sécurité.
 */
export const ERREURS_FLUX_IA: Record<AiErrorCode, { status: number; code: string }> = {
  cap_reached: { status: 402, code: "PLAFOND_ATTEINT" },
  not_configured: { status: 503, code: "IA_NON_CONFIGUREE" },
  auth: { status: 502, code: "IA_CLE_REFUSEE" },
  credit: { status: 402, code: "IA_CREDIT_EPUISE" },
  rate_limited: { status: 429, code: "IA_LIMITE_REQUETES" },
  timeout: { status: 504, code: "IA_DELAI_DEPASSE" },
  server: { status: 502, code: "ERREUR_IA" },
  network: { status: 502, code: "ERREUR_IA" },
  bad_request: { status: 502, code: "ERREUR_IA" },
  refused: { status: 502, code: "ERREUR_IA" },
  invalid_output: { status: 502, code: "ERREUR_IA" },
  aborted: { status: 499, code: "INTERROMPU" },
};

const STATUTS_ERREUR_STORE: Partial<Record<string, { status: number; code: string }>> = {
  CONVERSATION_INTROUVABLE: { status: 404, code: "CONVERSATION_INTROUVABLE" },
  MESSAGE_VIDE: { status: 400, code: "MESSAGE_INVALIDE" },
  MESSAGE_TROP_LONG: { status: 400, code: "MESSAGE_INVALIDE" },
};

/** Reconnaît une `AiError` (y compris une instance d'un autre exemplaire du module, par sa forme). */
export function estAiError(erreur: unknown): erreur is AiError {
  if (erreur instanceof AiError) return true;
  const e = erreur as { name?: unknown; code?: unknown } | null;
  return typeof e === "object" && e !== null && e.name === "AiError" && typeof e.code === "string" && e.code in ERREURS_FLUX_IA;
}

/** Vrai si l'erreur est une interruption : `AiError` `aborted`, ou toute erreur survenue alors que le signal est annulé. */
export function estInterruption(erreur: unknown, signal?: AbortSignal | null): boolean {
  if (signal?.aborted) return true;
  if (estAiError(erreur) && erreur.code === "aborted") return true;
  return (erreur as { name?: unknown } | null)?.name === "AbortError";
}

/**
 * Charge d'un événement `error` pour une erreur reçue en cours de flux. Le message d'une `AiError` est déjà sûr (français, sans
 * clé) : il est quand même masqué et borné. Une exception inattendue donne « Erreur interne du serveur. » (500) : son détail
 * ne doit aller QUE dans `console.error`, jamais dans la base ni dans le flux.
 */
export function erreurFluxDepuis(erreur: unknown): ErreurFlux {
  if (erreur instanceof ErreurMoteur) return { error: messageSur(erreur.message), status: erreur.status, code: erreur.code };
  if (estAiError(erreur)) {
    const cible = ERREURS_FLUX_IA[erreur.code];
    return { error: messageSur(erreur.message) || MESSAGE_ERREUR_INTERNE, status: cible.status, code: cible.code };
  }
  if (erreur instanceof ErreurStoreChat) {
    const cible = STATUTS_ERREUR_STORE[erreur.code];
    if (cible) return { error: messageSur(erreur.message), ...cible };
  }
  return { error: MESSAGE_ERREUR_INTERNE, status: 500, code: "ERREUR_INTERNE" };
}

/** Vrai si l'erreur est attendue (son message est déjà sûr) ; faux pour une exception inattendue à journaliser. */
export function estErreurAttendue(erreur: unknown): boolean {
  return erreur instanceof ErreurMoteur || estAiError(erreur) || (erreur instanceof ErreurStoreChat && STATUTS_ERREUR_STORE[erreur.code] !== undefined);
}

/** Détail technique d'une exception pour `console.error` (masqué, sur une ligne, borné ; jamais de pile). */
export function detailErreur(erreur: unknown): string {
  const brut = erreur instanceof Error ? `${erreur.name}: ${erreur.message}` : String(erreur);
  return messageSur(brut);
}

// ── Appels d'outils ───────────────────────────────────────────

const ID_APPEL_MAX = 64;

/**
 * Identifiants d'appels uniques pour TOUT le message (le client les rend uniques dans un tour ; d'un tour à l'autre, un
 * fournisseur peut réutiliser `call_1`) : un identifiant vide ou déjà vu reçoit un suffixe. `utilises` est complété.
 */
export function idsUniques(appels: readonly AppelOutilModele[], utilises: Set<string>): AppelOutilModele[] {
  return appels.map((appel, i) => {
    const brut = typeof appel.id === "string" ? appel.id.slice(0, ID_APPEL_MAX) : "";
    const base = brut || `call_${utilises.size + i + 1}`;
    let id = base;
    for (let n = 2; utilises.has(id); n += 1) id = `${base}_${n}`;
    utilises.add(id);
    return { id, nom: typeof appel.nom === "string" ? appel.nom : "", arguments: typeof appel.arguments === "string" ? appel.arguments : "" };
  });
}

/**
 * Arguments d'un appel tels qu'ils sont renvoyés au modèle dans le message `assistant` du tour suivant : inchangés s'ils sont un
 * objet JSON (ou vides), sinon `{}` (un fournisseur peut refuser un historique dont les arguments ne sont pas un objet JSON ; le
 * message `tool` explique de toute façon au modèle que ses arguments étaient illisibles).
 */
export function argumentsPourApi(brut: string): string {
  if (brut.trim() === "") return "{}";
  try {
    const valeur: unknown = JSON.parse(brut);
    return typeof valeur === "object" && valeur !== null && !Array.isArray(valeur) ? brut : "{}";
  } catch {
    return "{}";
  }
}

/** Message `assistant` d'un tour avec outils, à renvoyer au tour suivant de la MÊME réponse. */
export function messageAssistantApi(texte: string, appels: readonly AppelOutilModele[], raisonnementDetails: unknown[] | null): MessageApi {
  const toolCalls: AppelOutilApi[] = appels.map((a) => ({ id: a.id, type: "function", function: { name: a.nom, arguments: argumentsPourApi(a.arguments) } }));
  return {
    role: "assistant",
    content: texte === "" ? null : texte,
    tool_calls: toolCalls,
    ...(raisonnementDetails && raisonnementDetails.length > 0 ? { reasoning_details: raisonnementDetails } : {}),
  };
}

const CODES_OUTIL = new Set<string>(CHAT_TOOL_ERROR_CODES);

/** Code d'erreur d'outil lu en base (texte libre) : un code inconnu devient `ERREUR`. */
export function codeOutilSur(code: string | null | undefined): ChatToolErrorCode {
  return typeof code === "string" && CODES_OUTIL.has(code) ? (code as ChatToolErrorCode) : "ERREUR";
}

// ── Usage cumulé ──────────────────────────────────────────────

export interface UsageCumule {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const nombreSur = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** Ajoute l'usage d'un appel au modèle (valeurs invalides ou négatives ignorées). */
export function cumulerUsage(total: UsageCumule, usage: Partial<UsageCumule> | null | undefined): UsageCumule {
  return {
    inputTokens: total.inputTokens + Math.round(nombreSur(usage?.inputTokens)),
    outputTokens: total.outputTokens + Math.round(nombreSur(usage?.outputTokens)),
    costUsd: total.costUsd + nombreSur(usage?.costUsd),
  };
}
