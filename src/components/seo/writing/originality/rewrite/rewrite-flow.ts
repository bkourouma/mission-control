/** Déroulement d'une réécriture : devis → confirmation → exécution → révision. Réducteur pur. */
import type { RewriteQuoteView, RewriteResult } from "@/lib/seo/originality/types";
import { reviewReducer, toReviewItems, type ReviewItem, type RewriteErrorInfo } from "./rewrite-logic";

export type RewriteFlowState =
  | { phase: "idle" }
  | { phase: "quoting"; indexes: number[]; notice?: string }
  | { phase: "confirm"; indexes: number[]; quote: RewriteQuoteView; notice?: string }
  | { phase: "running"; indexes: number[] }
  | { phase: "review"; items: ReviewItem[]; costUsd: number; requestedCount: number }
  | { phase: "error"; error: RewriteErrorInfo };

export type RewriteFlowAction =
  | { type: "ask"; indexes: number[] }
  | { type: "quoted"; quote: RewriteQuoteView }
  | { type: "confirm" }
  | { type: "done"; result: RewriteResult; requestedCount: number }
  | { type: "conflict"; message: string }
  | { type: "failed"; error: RewriteErrorInfo }
  | { type: "cancel" }
  | { type: "close" }
  | { type: "accept"; passageIndex: number }
  | { type: "reject"; passageIndex: number }
  | { type: "applyFailed"; passageIndex: number; message: string };

export const initialRewriteFlow: RewriteFlowState = { phase: "idle" };

/** Une action qui ne correspond pas à l'étape en cours est ignorée : même objet renvoyé. */
export function rewriteFlowReducer(state: RewriteFlowState, action: RewriteFlowAction): RewriteFlowState {
  switch (action.type) {
    case "ask":
      return (state.phase === "idle" || state.phase === "error") && action.indexes.length > 0 ? { phase: "quoting", indexes: action.indexes } : state;
    case "quoted":
      return state.phase === "quoting" ? { phase: "confirm", indexes: state.indexes, quote: action.quote, notice: state.notice } : state;
    case "confirm":
      return state.phase === "confirm" ? { phase: "running", indexes: state.indexes } : state;
    case "done":
      return state.phase === "running"
        ? { phase: "review", items: toReviewItems(action.result.proposals), costUsd: action.result.costUsd, requestedCount: action.requestedCount }
        : state;
    case "conflict":
      return state.phase === "running" ? { phase: "quoting", indexes: state.indexes, notice: action.message } : state;
    case "failed":
      return state.phase === "quoting" || state.phase === "running" ? { phase: "error", error: action.error } : state;
    case "cancel":
      return state.phase === "quoting" || state.phase === "confirm" ? { phase: "idle" } : state;
    case "close":
      return state.phase === "error" || state.phase === "review" ? { phase: "idle" } : state;
    case "accept":
    case "reject":
    case "applyFailed": {
      if (state.phase !== "review") return state;
      const items = reviewReducer(
        state.items,
        action.type === "applyFailed"
          ? { type: "fail", passageIndex: action.passageIndex, message: action.message }
          : { type: action.type, passageIndex: action.passageIndex },
      );
      return items === state.items ? state : { ...state, items };
    }
  }
}
