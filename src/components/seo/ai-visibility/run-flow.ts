/**
 * Déroulement du lancement d'un relevé : devis → confirmation → suivi. Réducteur pur et boucle d'interrogation testables
 * sans DOM (l'attente est injectable).
 */
import type { VisibilityQuoteDto, VisibilityRunDto } from "@/lib/seo/ai-visibility/api-types";
import { POLL_INTERVAL_MS, POLL_MAX_TRIES } from "./logic";

export type RunFlowState =
  | { phase: "idle" }
  | { phase: "quoting"; notice?: string }
  | { phase: "confirm"; quote: VisibilityQuoteDto; notice?: string }
  | { phase: "starting" }
  | { phase: "running"; run: VisibilityRunDto }
  /** Le suivi automatique s'est arrêté (75 interrogations) alors que le relevé tourne peut-être encore. */
  | { phase: "stalled"; run: VisibilityRunDto }
  | { phase: "done"; run: VisibilityRunDto }
  /** Le relevé a été annulé par l'utilisateur : il peut être repris. */
  | { phase: "cancelled"; run: VisibilityRunDto }
  | { phase: "error"; message: string };

export type RunFlowAction =
  | { type: "ask" }
  | { type: "quoted"; quote: VisibilityQuoteDto }
  | { type: "costChanged"; message: string }
  | { type: "confirm" }
  | { type: "resume" }
  | { type: "started"; run: VisibilityRunDto }
  | { type: "progress"; run: VisibilityRunDto }
  | { type: "stalled" }
  | { type: "cancelled"; run: VisibilityRunDto }
  | { type: "failed"; message: string }
  | { type: "cancel" };

/** État initial : un relevé déjà en cours (chargé avec l'aperçu) reprend directement le suivi. */
export function initialRunFlow(activeRun: VisibilityRunDto | null | undefined): RunFlowState {
  return activeRun && activeRun.state === "RUNNING" ? { phase: "running", run: activeRun } : { phase: "idle" };
}

/** Une action qui ne correspond pas à l'étape en cours (réponse tardive, double clic) est ignorée : même objet renvoyé. */
export function runFlowReducer(state: RunFlowState, action: RunFlowAction): RunFlowState {
  switch (action.type) {
    case "ask":
      return state.phase === "idle" || state.phase === "done" || state.phase === "error" || state.phase === "cancelled" ? { phase: "quoting" } : state;
    case "quoted":
      return state.phase === "quoting" ? { phase: "confirm", quote: action.quote, notice: state.notice } : state;
    case "costChanged":
      return state.phase === "starting" ? { phase: "quoting", notice: action.message } : state;
    case "confirm":
    case "resume":
      return (action.type === "confirm" && state.phase === "confirm") || (action.type === "resume" && (state.phase === "idle" || state.phase === "error" || state.phase === "done" || state.phase === "cancelled"))
        ? { phase: "starting" }
        : state;
    case "started":
      return state.phase === "starting" ? (action.run.state === "RUNNING" ? { phase: "running", run: action.run } : { phase: "done", run: action.run }) : state;
    case "progress":
      return state.phase === "running" || state.phase === "stalled" ? (action.run.state === "RUNNING" ? { phase: "running", run: action.run } : { phase: "done", run: action.run }) : state;
    case "stalled":
      return state.phase === "running" ? { phase: "stalled", run: state.run } : state;
    case "cancelled":
      // Réponse d'annulation : acceptée pendant le suivi, ou juste après que le suivi a vu l'arrêt du même relevé.
      return state.phase === "running" || state.phase === "stalled" || (state.phase === "done" && state.run.id === action.run.id) ? { phase: "cancelled", run: action.run } : state;
    case "failed":
      return state.phase === "quoting" || state.phase === "starting" || state.phase === "running" ? { phase: "error", message: action.message } : state;
    case "cancel":
      return state.phase === "quoting" || state.phase === "confirm" ? { phase: "idle" } : state;
  }
}

export interface PollOptions {
  runStatus: (runId: string) => Promise<{ run: VisibilityRunDto }>;
  runId: string;
  onUpdate: (run: VisibilityRunDto) => void;
  /** Appelé quand les interrogations sont épuisées alors que le relevé tourne encore. */
  onStalled: () => void;
  /** Appelé sur erreur réseau ou serveur (le suivi s'arrête). */
  onError: (error: unknown) => void;
  isCancelled: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  intervalMs?: number;
  maxTries?: number;
}

/**
 * Interroge `runStatus` toutes les `intervalMs` (4 s), `maxTries` fois au plus (75). S'arrête dès que le relevé n'est plus
 * « en cours », à l'annulation (démontage de l'écran) ou à la première erreur.
 */
export async function pollRun(opts: PollOptions): Promise<void> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const interval = opts.intervalMs ?? POLL_INTERVAL_MS;
  const maxTries = opts.maxTries ?? POLL_MAX_TRIES;
  for (let i = 0; i < maxTries; i += 1) {
    await sleep(interval);
    if (opts.isCancelled()) return;
    try {
      const { run } = await opts.runStatus(opts.runId);
      if (opts.isCancelled()) return;
      opts.onUpdate(run);
      if (run.state !== "RUNNING") return;
    } catch (error) {
      if (!opts.isCancelled()) opts.onError(error);
      return;
    }
  }
  if (!opts.isCancelled()) opts.onStalled();
}
