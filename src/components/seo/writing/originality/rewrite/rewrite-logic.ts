/** Logique pure de la réécriture anti-reprise (sans React ni DOM). */
import { REWRITE_MAX_PASSAGES, type CopiedPassage, type OriginalityReport, type RewriteProposal, type RewriteQuoteView } from "@/lib/seo/originality/types";
import { OTHER_TITLE, describeServiceError, errorStatus } from "../../service-error";
import { formatCostUsd } from "../logic";

function plural(n: number, one: string, many: string): string {
  return n > 1 ? many : one;
}

// ---- Choix des passages ----

/** Indices BRUTS (ordre de `report.passages`) des passages, dans l'ordre d'affichage (triés par position, comme sortPassages). */
function displayOrderIndexes(report: OriginalityReport): number[] {
  return report.passages
    .map((passage, index) => ({ passage, index }))
    .sort((a, b) => a.passage.start - b.passage.start || a.passage.end - b.passage.end || a.index - b.index)
    .map((entry) => entry.index);
}

function rawIndexOf(report: OriginalityReport, passage: CopiedPassage): number {
  const same = report.passages.indexOf(passage);
  if (same >= 0) return same;
  return report.passages.findIndex(
    (p) => p.start === passage.start && p.end === passage.end && p.sourceId === passage.sourceId && p.wordCount === passage.wordCount,
  );
}

/** « all » : les REWRITE_MAX_PASSAGES premiers passages affichés ; sinon l'indice du passage (liste vide s'il est introuvable). */
export function candidateIndexes(report: OriginalityReport, which: "all" | CopiedPassage): number[] {
  if (which === "all") return displayOrderIndexes(report).slice(0, REWRITE_MAX_PASSAGES);
  const index = rawIndexOf(report, which);
  return index >= 0 ? [index] : [];
}

/** Numéro d'affichage (1..n) d'un passage désigné par son indice brut ; null s'il n'existe pas. */
export function displayNumber(report: OriginalityReport, rawIndex: number): number | null {
  const position = displayOrderIndexes(report).indexOf(rawIndex);
  return position >= 0 ? position + 1 : null;
}

export function globalRewriteLabel(report: OriginalityReport): string {
  return report.passages.length > REWRITE_MAX_PASSAGES
    ? `Réécrire les ${REWRITE_MAX_PASSAGES} premiers passages`
    : "Réécrire tous les passages";
}

// ---- Devis ----

/** Plafond de coût envoyé au serveur : le devis arrondi à 6 décimales, jamais négatif. */
export function maxCostForRewrite(quote: RewriteQuoteView): number {
  const v = quote.estimatedCostUsd;
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * 1e6) / 1e6;
}

export function passagesLabel(n: number): string {
  return `${n} ${plural(n, "passage", "passages")}`;
}

export function rewriteQuoteText(quote: RewriteQuoteView): string {
  return `Réécriture de ${passagesLabel(quote.passages)} par l'IA. Coût maximal estimé : ${formatCostUsd(quote.estimatedCostUsd)}. Claude propose, vous décidez : rien n'est modifié sans votre accord.`;
}

export function rewriteConfirmLabel(quote: RewriteQuoteView): string {
  return `Lancer la réécriture (coût max. : ${formatCostUsd(quote.estimatedCostUsd)})`;
}

// ---- Erreurs ----

export type RewriteErrorKind = "stale" | "cost_changed" | "cap_reached" | "not_configured" | "other";

export interface RewriteErrorInfo {
  kind: RewriteErrorKind;
  title: string;
  message: string;
  settingsAnchor: "ia" | null;
}

function errorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

/**
 * Lecture d'une erreur d'API. Un 409 sans code lisible (le client d'API ne transmet pas toujours `code`) est lu ainsi :
 * message évoquant un relevé périmé → « stale » ; sinon, à la demande de devis → « stale », au lancement → « cost_changed ».
 */
export function classifyRewriteError(error: unknown, step: "quote" | "run" = "run"): RewriteErrorInfo {
  const status = errorStatus(error);
  const code = errorCode(error);
  const info = describeServiceError(error, "ai");
  if (info.kind === "cap_reached") return { kind: "cap_reached", title: info.title, message: info.message, settingsAnchor: "ia" };
  if (info.kind === "not_configured") return { kind: "not_configured", title: info.title, message: info.message, settingsAnchor: "ia" };
  if (status === 409) {
    const staleByMessage = /p[ée]rim|obsol[eè]te/i.test(error instanceof Error ? error.message : "");
    const stale = code === "run_stale" || (code !== "cost_changed" && (staleByMessage || step === "quote"));
    if (stale) {
      return { kind: "stale", title: "Relevé périmé", message: "Le texte a changé depuis cette analyse : relancez l'analyse avant de réécrire des passages.", settingsAnchor: null };
    }
    return { kind: "cost_changed", title: "Devis à relire", message: "Le coût estimé a changé : relisez le nouveau devis avant de confirmer.", settingsAnchor: null };
  }
  return { kind: "other", title: info.title === OTHER_TITLE ? "Réécriture impossible" : info.title, message: info.message, settingsAnchor: null };
}

// ---- Révision des propositions ----

export type ReviewStatus = "pending" | "accepted" | "rejected";

export interface ReviewItem {
  proposal: RewriteProposal;
  status: ReviewStatus;
  /** Message d'échec de la dernière tentative d'application, ou null. */
  failure: string | null;
}

export const APPLY_FAILURE_MESSAGE =
  "Le texte a changé autour de ce passage : la proposition ne peut plus être appliquée. Refusez-la ou relancez l'analyse.";

/** Propositions dans l'ordre d'affichage des passages (position dans le texte). */
export function toReviewItems(proposals: readonly RewriteProposal[]): ReviewItem[] {
  return [...proposals]
    .sort((a, b) => a.start - b.start || a.end - b.end || a.passageIndex - b.passageIndex)
    .map((proposal) => ({ proposal, status: "pending" as const, failure: null }));
}

export type ReviewAction =
  | { type: "accept"; passageIndex: number }
  | { type: "reject"; passageIndex: number }
  | { type: "fail"; passageIndex: number; message: string };

/** Une décision sur une proposition déjà tranchée ou inconnue est ignorée (même tableau renvoyé). */
export function reviewReducer(items: ReviewItem[], action: ReviewAction): ReviewItem[] {
  const at = items.findIndex((it) => it.proposal.passageIndex === action.passageIndex);
  if (at < 0 || items[at].status !== "pending") return items;
  const current = items[at];
  const next: ReviewItem =
    action.type === "accept"
      ? { ...current, status: "accepted", failure: null }
      : action.type === "reject"
        ? { ...current, status: "rejected", failure: null }
        : { ...current, failure: action.message };
  return items.map((it, i) => (i === at ? next : it));
}

export function reviewCounts(items: readonly ReviewItem[]): { accepted: number; rejected: number; pending: number } {
  let accepted = 0;
  let rejected = 0;
  let pending = 0;
  for (const it of items) {
    if (it.status === "accepted") accepted += 1;
    else if (it.status === "rejected") rejected += 1;
    else pending += 1;
  }
  return { accepted, rejected, pending };
}

export function reviewSummary(items: readonly ReviewItem[]): string {
  const { accepted, rejected, pending } = reviewCounts(items);
  return `${accepted} ${plural(accepted, "acceptée", "acceptées")}, ${rejected} ${plural(rejected, "refusée", "refusées")}, ${pending} à examiner`;
}

export function missingProposalsNotice(requested: number, received: number): string | null {
  const missing = requested - received;
  if (missing <= 0) return null;
  return missing === 1 ? "1 passage n'a pas reçu de proposition." : `${missing} passages n'ont pas reçu de proposition.`;
}

export function rewriteCostText(costUsd: number): string {
  return `Coût de la réécriture : ${formatCostUsd(costUsd)}`;
}

/**
 * Position actuelle d'une proposition dans le texte vivant : offsets du relevé décalés de l'écart de longueur de chaque
 * proposition déjà acceptée située avant. Null si une proposition acceptée la chevauche ou si le texte à cette position
 * n'est plus l'original.
 */
export function locateProposal(liveText: string, items: readonly ReviewItem[], item: ReviewItem): { start: number; end: number } | null {
  const target = item.proposal;
  let shift = 0;
  for (const other of items) {
    if (other === item || other.status !== "accepted") continue;
    const p = other.proposal;
    if (p.start < target.end && p.end > target.start) return null; // chevauchement
    if (p.end <= target.start) shift += p.rewritten.length - (p.end - p.start);
  }
  const start = target.start + shift;
  const end = target.end + shift;
  if (start < 0 || liveText.slice(start, end) !== target.original) return null;
  return { start, end };
}

/** Décision à enregistrer après un clic sur « Accepter » : appliquée, ou échec d'application avec son message. */
export type AcceptDecision = { type: "accept"; passageIndex: number } | { type: "applyFailed"; passageIndex: number; message: string };

/**
 * Tente d'appliquer la proposition `passageIndex` : position recalculée sur le texte vivant (`locateProposal`), puis `onApply`.
 * Renvoie null si la proposition est inconnue ou déjà tranchée. Ne dépend pas de la péremption du relevé.
 */
export function decideAccept(
  items: readonly ReviewItem[],
  passageIndex: number,
  deps: { getLiveText: () => string; onApply: (change: { start: number; end: number; expectedText: string; replacement: string }) => boolean },
): AcceptDecision | null {
  const item = items.find((it) => it.proposal.passageIndex === passageIndex);
  if (!item || item.status !== "pending") return null;
  const position = locateProposal(deps.getLiveText(), items, item);
  const applied = position
    ? deps.onApply({ start: position.start, end: position.end, expectedText: item.proposal.original, replacement: item.proposal.rewritten })
    : false;
  return applied ? { type: "accept", passageIndex } : { type: "applyFailed", passageIndex, message: APPLY_FAILURE_MESSAGE };
}
