/**
 * Exécution d'un relevé de visibilité IA : couples (invite × modèle) traités UN PAR UN, avec reprise.
 *
 * Fonction pure du point de vue de la base et du réseau : le stockage (`RunnerStore`) et l'appel au modèle
 * (`RunnerSearch`) sont injectés, ce qui permet de tester sans OpenRouter ni base.
 *
 * Règles :
 * - exécution séquentielle (jamais deux appels en même temps), un résultat enregistré dès qu'il est obtenu ;
 * - reprise : les couples déjà réussis (`store.doneKeys`) ne sont jamais rejoués ni repayés ; un couple en échec est rejoué ;
 * - avant chaque appel, le reste du plafond mensuel d'IA est comparé au coût estimé de l'appel ;
 * - erreur « fatale » (clé absente ou refusée, plafond, crédit épuisé, annulation) : le relevé s'arrête, il reste reprenable ;
 * - erreur ponctuelle (délai, réseau, réponse invalide, refus du modèle) : le couple est enregistré en échec et on continue ;
 *   après `MAX_CONSECUTIVE_FAILURES` échecs de suite, le relevé s'arrête (inutile de payer pour rien) ;
 * - un échec déjà facturé (`AiError.costUsd`) garde son coût : il est enregistré avec le résultat en échec et cumulé au relevé
 *   (y compris quand l'erreur est fatale) ;
 * - toute erreur levée après l'annulation du signal est traitée comme une annulation ;
 * - la réponse du modèle est une donnée non fiable : elle n'est qu'analysée (`analyzeAnswer`), jamais interprétée.
 */
import { AiError } from "../ai/errors";
import { analyzeAnswer } from "./analyze";
import { estimateCallCostUsd, markModelUnavailable } from "./models";
import type { AnalysedAnswer } from "./types";

/** Échecs ponctuels de suite après lesquels le relevé s'arrête. */
export const MAX_CONSECUTIVE_FAILURES = 4;

export interface RunnerPair {
  promptId: string;
  promptText: string;
  /** Profil de l'internaute (« Je suis … »), figé au lancement ; absent = aucun. */
  persona?: string | null;
  model: string;
}

export const pairKey = (pair: Pick<RunnerPair, "promptId" | "model">): string => `${pair.promptId}\u0000${pair.model}`;

/** Résultat d'un appel au modèle (déjà converti par l'adaptateur de `aiSearch`). */
export interface RunnerSearchResult {
  text: string;
  citations: { url: string; title?: string | null }[];
  /** Coût réel rapporté (dollars). */
  costUsd: number;
}

export type RunnerSearch = (pair: RunnerPair, signal?: AbortSignal) => Promise<RunnerSearchResult>;

export interface SavedResult {
  pair: RunnerPair;
  /** Réponse analysée ; null pour un échec. */
  answer: AnalysedAnswer | null;
  /** Message français de l'échec, sans secret. */
  error: string | null;
  costUsd: number;
}

export interface RunnerStore {
  /** Clés (`pairKey`) des couples déjà obtenus avec succès pour ce relevé. */
  doneKeys(): Promise<Set<string>>;
  saveResult(result: SavedResult): Promise<void>;
}

export type RunStopReason = "completed" | "cap_reached" | "not_configured" | "auth" | "credit" | "aborted" | "too_many_failures" | "model_unavailable";

export const MODEL_UNAVAILABLE_MESSAGE = "Relevé partiel : un modèle a été refusé définitivement (HTTP 404). Les réponses obtenues et leurs coûts sont conservés. Il ne sera plus proposé dans le devis suivant : créez un nouveau relevé avec les modèles disponibles (ou corrigez SEO_AI_VISIBILITY_MODELS) ; ce relevé historique ne sera pas relancé.";
/** Même cause, mais aucune réponse n'a été obtenue : ce n'est pas un relevé partiel. */
export const MODEL_UNAVAILABLE_NO_ANSWER_MESSAGE = "Aucun modèle n'a répondu : au moins un a été refusé définitivement (HTTP 404). Corrigez la liste des modèles (variable SEO_AI_VISIBILITY_MODELS), puis créez un nouveau relevé ; ce relevé ne sera pas relancé.";
/** Motif enregistré sur une réponse dont le modèle n'existe plus chez le fournisseur (affiché dans la cellule). */
export const MODEL_UNAVAILABLE_RESULT_ERROR = "Modèle indisponible chez le fournisseur (HTTP 404).";

/** Vrai pour l'un des deux messages « modèle refusé définitivement » (relevé non reprenable). */
export const isModelUnavailableMessage = (m: string | null | undefined): boolean => m === MODEL_UNAVAILABLE_MESSAGE || m === MODEL_UNAVAILABLE_NO_ANSWER_MESSAGE;

export interface RunReport {
  total: number;
  /** Couples déjà faits avant cet appel (reprise). */
  alreadyDone: number;
  succeeded: number;
  failed: number;
  costUsd: number;
  stopReason: RunStopReason;
  /** Message français pour l'écran, nul quand le relevé est complet. */
  message: string | null;
  /** Vrai s'il reste des couples à traiter (relevé reprenable). */
  resumable: boolean;
}

export interface ExecuteRunInput {
  pairs: RunnerPair[];
  site: { domain: string; brandTerms?: string[] };
  competitors: { domain: string; brandTerms?: string[] }[];
  store: RunnerStore;
  search: RunnerSearch;
  /** Reste du plafond mensuel d'IA (dollars). */
  remainingUsd: () => Promise<number>;
  signal?: AbortSignal;
  /** Coût estimé d'un appel (par défaut `estimateCallCostUsd`). */
  estimateCost?: (model: string) => number;
}

const FATAL: Partial<Record<string, Exclude<RunStopReason, "completed">>> = {
  cap_reached: "cap_reached",
  not_configured: "not_configured",
  auth: "auth",
  credit: "credit",
  aborted: "aborted",
};

const STOP_MESSAGES: Record<Exclude<RunStopReason, "completed">, string> = {
  model_unavailable: MODEL_UNAVAILABLE_MESSAGE,
  cap_reached: "Le plafond mensuel d'IA est atteint : le relevé est interrompu. Relevez le plafond dans Paramètres › IA, puis reprenez le relevé.",
  not_configured: "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur. Le relevé pourra être repris ensuite.",
  auth: "La clé OpenRouter est refusée : le relevé est interrompu. Vérifiez la clé, puis reprenez le relevé.",
  credit: "Le crédit OpenRouter est épuisé : le relevé est interrompu. Rechargez le compte, puis reprenez le relevé.",
  aborted: "Le relevé a été interrompu. Vous pouvez le reprendre : les réponses déjà obtenues sont conservées.",
  too_many_failures: "Plusieurs appels de suite ont échoué : le relevé est interrompu. Réessayez dans un instant, les réponses déjà obtenues sont conservées.",
};

/** Message d'échec d'un couple, sans détail du fournisseur au-delà de ce que `AiError` a déjà nettoyé. */
function failureMessage(error: unknown): string {
  if (error instanceof AiError) return error.message;
  return "Le relevé de cette réponse a échoué (erreur inattendue).";
}

/** Coût déjà facturé par un appel qui a échoué (réponse refusée ou illisible mais payée) ; 0 sinon. */
export function failedCallCostUsd(error: unknown): number {
  const cost = error instanceof AiError ? (error.costUsd ?? 0) : 0;
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

export async function executeRun(input: ExecuteRunInput): Promise<RunReport> {
  const estimate = input.estimateCost ?? estimateCallCostUsd;
  const done = await input.store.doneKeys();
  const todo = input.pairs.filter((p) => !done.has(pairKey(p)));
  const report: RunReport = {
    total: input.pairs.length,
    alreadyDone: input.pairs.length - todo.length,
    succeeded: 0,
    failed: 0,
    costUsd: 0,
    stopReason: "completed",
    message: null,
    resumable: false,
  };

  const unavailableModels = new Set<string>();
  const unavailableMessage = (): string => (report.succeeded + report.alreadyDone > 0 ? MODEL_UNAVAILABLE_MESSAGE : MODEL_UNAVAILABLE_NO_ANSWER_MESSAGE);
  const stop = (reason: Exclude<RunStopReason, "completed">): RunReport => {
    const finalReason = unavailableModels.size && reason !== "aborted" ? "model_unavailable" : reason;
    report.stopReason = finalReason;
    report.message = finalReason === "model_unavailable" ? unavailableMessage() : STOP_MESSAGES[finalReason];
    report.resumable = finalReason !== "model_unavailable";
    report.costUsd = Math.round(report.costUsd * 1e6) / 1e6;
    return report;
  };

  let consecutiveFailures = 0;
  for (const pair of todo) {
    if (input.signal?.aborted) return stop("aborted");
    if (unavailableModels.has(pair.model)) {
      report.failed += 1;
      await input.store.saveResult({ pair, answer: null, error: `${MODEL_UNAVAILABLE_RESULT_ERROR} Cette invite n’a pas été envoyée.`, costUsd: 0 });
      continue;
    }

    let remaining: number;
    try {
      remaining = await input.remainingUsd();
    } catch {
      remaining = Number.POSITIVE_INFINITY; // lecture du compteur impossible : le client IA revérifie le plafond à chaque appel
    }
    if (remaining < estimate(pair.model)) return stop("cap_reached");

    let result: RunnerSearchResult;
    try {
      result = await input.search(pair, input.signal);
    } catch (error) {
      // Une erreur quelconque levée après l'annulation est une annulation (pas un échec ponctuel du couple).
      const fatal = (error instanceof AiError ? FATAL[error.code] : undefined) ?? (input.signal?.aborted ? "aborted" : undefined);
      const billed = failedCallCostUsd(error);
      if (fatal) {
        // Appel facturé malgré l'arrêt : le couple est enregistré en échec (rejoué à la reprise) pour que son coût soit compté.
        if (billed > 0) {
          report.failed += 1;
          report.costUsd += billed;
          await input.store.saveResult({ pair, answer: null, error: failureMessage(error), costUsd: billed });
        }
        return stop(fatal);
      }
      report.failed += 1;
      report.costUsd += billed;
      if (error instanceof AiError && error.status === 404) {
        unavailableModels.add(pair.model);
        markModelUnavailable(pair.model);
        await input.store.saveResult({ pair, answer: null, error: MODEL_UNAVAILABLE_RESULT_ERROR, costUsd: billed });
        continue;
      }
      consecutiveFailures += 1;
      await input.store.saveResult({ pair, answer: null, error: failureMessage(error), costUsd: billed });
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) return stop("too_many_failures");
      continue;
    }

    consecutiveFailures = 0;
    const answer = analyzeAnswer({
      text: result.text,
      citations: result.citations,
      siteDomain: input.site.domain,
      siteBrandTerms: input.site.brandTerms,
      competitors: input.competitors,
    });
    await input.store.saveResult({ pair, answer, error: null, costUsd: result.costUsd });
    report.succeeded += 1;
    report.costUsd += result.costUsd;
  }
  report.costUsd = Math.round(report.costUsd * 1e6) / 1e6;
  if (unavailableModels.size) {
    report.stopReason = "model_unavailable";
    report.message = unavailableMessage();
    report.resumable = false;
  }
  return report;
}
