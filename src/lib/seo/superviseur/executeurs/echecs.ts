import { redactSecrets } from "@/lib/claude-run-events";
import { NO_CHANGE_PREFIX, NO_CHANGE_UNCONFIRMED_PREFIX } from "../types";

/**
 * Lecture des fins de run Claude qui ne produisent pas de pull request : « rien à modifier », cause réelle d'un échec, échec passager
 * (à réessayer) ou refus du contrôle de qualité du dépôt (husky). Pur : aucun accès à la base ni au réseau.
 */

// ── Reprises automatiques ────────────────────────────────────

/** Reprises automatiques au plus après un échec passager (la 1re exécution + 2 reprises = 3 essais en tout). */
export const MAX_AUTO_RETRIES = 2;
/** Attente avant chaque reprise : [après le 1er échec, après le 2e]. */
export const RETRY_DELAYS_MS: readonly number[] = [10 * 60_000, 45 * 60_000];
/** Au-delà de cette durée depuis le dernier échec passager, une reprise jamais partie (plafond, supervision coupée) est abandonnée. */
export const RETRY_GIVE_UP_MS = 6 * 3_600_000;
/** Après un refus de plafond (exécution CANCELLED), on ne réessaie pas avant ce délai : pas de journal envahi à chaque tick. */
export const RETRY_REFUSAL_THROTTLE_MS = 30 * 60_000;
/** Début du journal d'une exécution terminée par un échec passager : sert à compter les essais déjà faits. */
export const TRANSIENT_LOG_PREFIX = "Échec passager";
/** Début de `lastError` d'une recommandation APPROVED en attente de reprise automatique : marqueur lu par la reprise. */
export const RETRY_PENDING_PREFIX = "Nouvelle tentative automatique";

/**
 * Vrai si le journal d'une exécution porte une ligne « Échec passager… ». `journal.ts` horodate chaque ligne (« 2026-11-18T10:00:00Z … ») :
 * on cherche le préfixe en début de ligne, avec ou sans horodatage. Lecteur unique (retour-run.ts et reprise.ts).
 */
export function isTransientLog(log: string | null | undefined): boolean {
  return (log ?? "").split("\n").some((line) => {
    const text = line.replace(/^\S+Z\s+/, "");
    return text.startsWith(TRANSIENT_LOG_PREFIX);
  });
}

/** Délai d'attente avant la reprise n° `attempt` (1 = première reprise), borné aux délais prévus. */
export function retryDelayMs(attempt: number): number {
  const i = Math.min(Math.max(attempt, 1), RETRY_DELAYS_MS.length) - 1;
  return RETRY_DELAYS_MS[i];
}

// ── Cause réelle d'un échec ──────────────────────────────────

const MAX_CAUSE_CHARS = 600;

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** Message générique du relais : « Claude a terminé en erreur (<sous-type>) », sans la cause. Renvoie le sous-type, ou null si ce n'est pas ce message. */
export function genericErrorSubtype(error: string | null | undefined): string | null {
  const m = /^\s*Claude a termin[ée] en erreur\s*\(([^)]*)\)\s*$/i.exec(error ?? "");
  return m ? (m[1].trim() || "erreur") : null;
}

const SUBTYPE_HINTS: Record<string, string> = {
  error_max_turns: "Claude a atteint le nombre maximal d'étapes autorisé avant d'avoir fini (error_max_turns).",
  error_during_execution: "Claude a rencontré une erreur pendant son travail (error_during_execution).",
  error_max_budget_usd: "Claude a atteint le budget maximal du run (error_max_budget_usd).",
};

export interface RunFailureInput {
  /** `ClaudeRun.error` : message du relais. */
  error: string | null;
  /** `ClaudeRun.summary` : dernier message de Claude (résultat final). */
  summary: string | null;
  /** Titre et détail de la dernière erreur d'outil ou de log relevée dans les événements du run, s'il y en a une. */
  lastErrorEvent?: string | null;
}

/**
 * Cause lisible d'un run Claude en échec. Le relais écrit « Claude a terminé en erreur (success) » quand le résultat final porte
 * `is_error` avec le sous-type « success » : ce texte cache la vraie cause (« API Error : 529 », « Credit balance is too low »…), qu'on
 * va chercher dans le dernier message de Claude, puis dans la dernière erreur des événements. Jamais « (success) » seul.
 * Le texte rendu est masqué (secrets) et borné.
 */
export function describeRunFailure(input: RunFailureInput): string {
  const error = input.error?.trim() || null;
  const summary = input.summary?.trim() || null;
  const event = input.lastErrorEvent?.trim() || null;
  const subtype = genericErrorSubtype(error);
  let text: string;
  if (subtype === null) {
    text = error ?? summary ?? event ?? "cause inconnue";
  } else if (subtype !== "success" && SUBTYPE_HINTS[subtype]) {
    text = [SUBTYPE_HINTS[subtype], summary].filter(Boolean).join(" Dernier message de Claude : ");
  } else if (summary || event) {
    text = `Claude a signalé une erreur : ${summary ?? event}`;
  } else if (subtype === "success") {
    text = "Claude a signalé une erreur sans en donner la cause (résultat marqué en erreur, sans message). Consultez le journal du run.";
  } else {
    text = `Claude a terminé en erreur (${subtype}) sans donner de cause. Consultez le journal du run.`;
  }
  return clip(redactSecrets(text), MAX_CAUSE_CHARS);
}

// ── Classement d'un échec ────────────────────────────────────

export type FailureClass = "HUSKY" | "TRANSIENT" | "DEFINITIVE";

const HUSKY = /\bhusky\b|pre-commit hook|lint-staged|commit-msg hook/i;
/**
 * Échecs qui disparaissent d'eux-mêmes : erreurs HTTP 5xx de GitHub ou de l'API, GraphQL, réseau, et poussée refusée pour un motif passager
 * (verrou de référence, branche distante en avance). Un « remote rejected » ou « failed to push » seul n'est PAS passager : sans l'un de ces motifs, il est définitif.
 */
const TRANSIENT =
  /\b(?:http\s*)?50[0234]\b|bad gateway|service unavailable|gateway time-?out|something went wrong|graphql|overloaded|\b529\b|etimedout|econnreset|econnrefused|socket hang up|network error|could not resolve host|temporar(?:y|ily)|try again|cannot lock ref|non-fast-forward|fetch first/i;
/** Refus permanents : permissions, branche protégée, règles du dépôt, authentification, quota. Ils l'emportent sur un mot passager. */
const PERMANENT =
  /protected branch|\bGH0\d\d\b|permission denied|\b40[13]\b|authentication failed|bad credentials|credit balance|hit your limit|quota|archived|declined|rule violations|refusing to allow|pre-receive|workflow scope|`?workflow`? scope/i;
/** Sous-types d'échec du relais qui ne se règlent pas en réessayant. */
const DEFINITIVE_SUBTYPES = ["error_max_turns", "error_max_budget_usd", "error_during_execution"];

/**
 * Classe un échec de run sur le message du relais (`ClaudeRun.error`) et la dernière erreur des événements, JAMAIS sur le résumé libre de
 * Claude (il peut citer une erreur d'API sans que le run soit à réessayer). Husky d'abord (message explicite, FAILED), puis les sous-types
 * définitifs, puis passager (à réessayer), sinon définitif (FAILED).
 */
export function classifyFailure(input: { error: string | null | undefined; lastErrorEvent?: string | null }): FailureClass {
  const text = `${input.error ?? ""}\n${input.lastErrorEvent ?? ""}`;
  if (HUSKY.test(text)) return "HUSKY";
  const subtype = genericErrorSubtype(input.error);
  if (subtype !== null && DEFINITIVE_SUBTYPES.includes(subtype)) return "DEFINITIVE";
  if (PERMANENT.test(text)) return "DEFINITIVE";
  return TRANSIENT.test(text) ? "TRANSIENT" : "DEFINITIVE";
}

/** Message d'un refus du contrôle de qualité du dépôt (husky) : explicite, avec la cause. */
export function huskyMessage(cause: string): string {
  return `Le contrôle de qualité du dépôt (husky, avant commit) a refusé la modification de Claude : ${clip(cause, 400)}. Corrigez la cause dans le dépôt (lint, types ou tests), puis réessayez.`;
}

/** Journal de l'exécution (et message de la recommandation) pour une reprise automatique prévue. `attempt` = numéro de la reprise à venir. */
export function retryScheduledLine(attempt: number, cause: string, now: Date): { log: string; lastError: string } {
  const at = new Date(now.getTime() + retryDelayMs(attempt)).toISOString().slice(11, 16);
  return {
    log: `${TRANSIENT_LOG_PREFIX} (reprise automatique ${attempt}/${MAX_AUTO_RETRIES} prévue) : ${clip(cause, 400)}`,
    lastError: `${RETRY_PENDING_PREFIX} ${attempt}/${MAX_AUTO_RETRIES} vers ${at} UTC après un échec passager : ${clip(cause, 400)}`,
  };
}

/** Message final quand les reprises sont épuisées : FAILED avec le détail. */
export function retriesExhaustedMessage(cause: string): string {
  return `${TRANSIENT_LOG_PREFIX} persistant : ${MAX_AUTO_RETRIES} reprises automatiques n'ont pas suffi. Dernière cause : ${clip(cause, 400)}. Réessayez plus tard.`;
}

// ── « Claude n'a rien modifié » ──────────────────────────────

const DEFAULT_NO_CHANGE = "Claude a examiné la demande et n'a rien trouvé à modifier dans le dépôt (il n'a pas donné de motif).";
/** Marqueur que la consigne de l'issue demande à Claude de mettre en tête de son dernier message quand il n'y a rien à modifier. */
export const NO_CHANGE_MARKER = "RIEN À MODIFIER";

/** Vrai si le dernier message de Claude commence par le marqueur « RIEN À MODIFIER » demandé par la consigne. */
export function hasNoChangeMarker(summary: string | null | undefined): boolean {
  return /^\s*rien\s+[àa]\s+modifier\b/i.test(summary ?? "");
}

/**
 * `lastError` d'une recommandation RESOLVED. Avec le marqueur « RIEN À MODIFIER : » : « Aucune modification nécessaire : <motif> » (NO_CHANGE_PREFIX,
 * qui active la garde de réouverture). Sans marqueur : « Aucune modification faite : <dernier message> » (sans garde). Le motif est masqué
 * et borné ; à défaut, un texte par défaut.
 */
export function noChangeMessage(summary: string | null | undefined): string {
  const confirmed = hasNoChangeMarker(summary);
  const stripped = (summary ?? "").replace(/^\s*rien\s+[àa]\s+modifier\s*[:：\-–—]*\s*/i, "");
  const motif = clip(redactSecrets(stripped), MAX_CAUSE_CHARS);
  return `${confirmed ? NO_CHANGE_PREFIX : NO_CHANGE_UNCONFIRMED_PREFIX} : ${motif || DEFAULT_NO_CHANGE}`;
}
