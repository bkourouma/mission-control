/**
 * Déroulement d'une analyse d'originalité : devis → confirmation → lancement. Réducteur pur (testable sans DOM),
 * calqué sur le lancement d'un relevé de visibilité IA.
 */
import type { OriginalityQuoteView } from "@/lib/seo/originality/schemas";
import { OTHER_TITLE, describeServiceError, errorStatus, isTechnicalMessage } from "../service-error";

export type PanelError = {
  kind: "cap_reached" | "not_configured" | "conflict" | "other";
  title: string;
  message: string;
  settingsAnchor: "ia" | "releves" | null;
};

export type RunFlowState =
  | { phase: "idle" }
  | { phase: "quoting"; notice?: string }
  | { phase: "confirm"; quote: OriginalityQuoteView; notice?: string }
  | { phase: "running" }
  | { phase: "error"; error: PanelError };

export type RunFlowAction =
  | { type: "ask" }
  | { type: "quoted"; quote: OriginalityQuoteView }
  | { type: "requote" }
  | { type: "confirm" }
  | { type: "started" }
  | { type: "conflict"; message: string }
  | { type: "failed"; error: PanelError }
  | { type: "cancel" }
  | { type: "dismiss" };

export const initialFlow: RunFlowState = { phase: "idle" };

const NOT_CONFIGURED_MESSAGE =
  "DataForSEO n'est pas configuré : l'analyse ne peut pas lire les pages concurrentes. Prévenez la personne qui administre le tableau de bord.";
const CONFLICT_MESSAGE = "Le devis a changé ou une analyse est déjà en cours. Relisez le devis puis confirmez à nouveau.";

/** Message du serveur s'il est lisible (court, pas un repli « Erreur 409 »), sinon null. */
function serverMessage(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const message = error.message.trim();
  if (!message || message.length > 400 || /^Erreur \d{3}$/.test(message)) return null;
  // Déjà signalé dans la console par `describeServiceError` ; l'écran prend le texte de repli.
  if (isTechnicalMessage(message)) return null;
  return message;
}

export function classifyOriginalityError(error: unknown): PanelError {
  const status = errorStatus(error);
  const info = describeServiceError(error, "labs");
  if (info.kind === "cap_reached") {
    return { kind: "cap_reached", title: "Plafond DataForSEO atteint", message: info.message, settingsAnchor: info.settingsAnchor };
  }
  if (info.kind === "not_configured") {
    return { kind: "not_configured", title: "DataForSEO non configuré", message: serverMessage(error) ?? NOT_CONFIGURED_MESSAGE, settingsAnchor: info.settingsAnchor };
  }
  if (status === 409) {
    return { kind: "conflict", title: "Devis à relire", message: serverMessage(error) ?? CONFLICT_MESSAGE, settingsAnchor: null };
  }
  return { kind: "other", title: info.title === OTHER_TITLE ? "Analyse impossible" : info.title, message: info.message, settingsAnchor: null };
}

/** Une action qui ne correspond pas à l'étape en cours (réponse tardive, double clic) est ignorée : même objet renvoyé. */
export function originalityFlowReducer(state: RunFlowState, action: RunFlowAction): RunFlowState {
  switch (action.type) {
    case "ask":
      return state.phase === "idle" || state.phase === "error" ? { phase: "quoting" } : state;
    case "quoted":
      return state.phase === "quoting" ? { phase: "confirm", quote: action.quote, notice: state.notice } : state;
    case "requote":
      // Option changée pendant la confirmation : le devis affiché n'est plus le bon, on en redemande un.
      return state.phase === "confirm" ? { phase: "quoting" } : state;
    case "confirm":
      return state.phase === "confirm" ? { phase: "running" } : state;
    case "started":
      return state.phase === "running" ? { phase: "idle" } : state;
    case "conflict":
      return state.phase === "running" ? { phase: "quoting", notice: action.message } : state;
    case "failed":
      return state.phase === "quoting" || state.phase === "running" ? { phase: "error", error: action.error } : state;
    case "cancel":
      return state.phase === "quoting" || state.phase === "confirm" ? { phase: "idle" } : state;
    case "dismiss":
      return state.phase === "error" ? { phase: "idle" } : state;
  }
}

/** Plafond de coût envoyé au serveur (`maxCostUsd`) : le devis arrondi à 6 décimales, jamais négatif. */
export function maxCostFor(quote: OriginalityQuoteView): number {
  const v = quote.estimatedCostUsd;
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * 1e6) / 1e6;
}

export function canAsk(state: RunFlowState, ctx: { disabled: boolean; dirty: boolean }): boolean {
  return (state.phase === "idle" || state.phase === "error") && !ctx.disabled && !ctx.dirty;
}

export function askBlockedReason(ctx: { disabled: boolean; dirty: boolean; empty: boolean }): string | null {
  if (ctx.dirty) return "Enregistrez vos modifications avant d'analyser : l'analyse porte sur la dernière version enregistrée.";
  if (ctx.disabled) return "Une génération ou un enregistrement est en cours : patientez.";
  if (ctx.empty) return "Rédigez d'abord du texte à analyser.";
  return null;
}
