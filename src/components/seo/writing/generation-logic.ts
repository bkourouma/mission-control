import { ApiError } from "@/lib/api-client";
import { countWordsInHtml } from "@/lib/seo/writing/types";
import { formatDollars } from "./ai-settings-logic";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

/** Logique pure du panneau de génération d'article : activation, cadence, nettoyage du HTML, devis, textes. */

/** Intervalle minimal entre deux envois du texte cumulé à l'éditeur, en millisecondes. */
export const PROGRESS_INTERVAL_MS = 250;

export const BRIEF_REQUIRED_MESSAGE = "Validez d'abord le brief";
export const KEEP_HISTORY_MESSAGE = "Une version de votre texte actuel est conservée dans l'historique.";

export function canStartGeneration(input: { briefReady: boolean; running: boolean }): boolean {
  return input.briefReady && !input.running;
}

/** Explication affichée à côté du bouton désactivé ; nulle quand il est utilisable. */
export function generationDisabledReason(input: { briefReady: boolean }): string | null {
  return input.briefReady ? null : BRIEF_REQUIRED_MESSAGE;
}

export function generateButtonLabel(hasContent: boolean): string {
  return hasContent ? "Régénérer l'article" : "Générer l'article";
}

/** Avertissement affiché avant de remplacer un texte existant. */
export function replaceWarning(): { title: string; message: string; confirmLabel: string; cancelLabel: string } {
  return {
    title: "Remplacer le texte actuel ?",
    message: `L'article généré remplacera le contenu de l'éditeur. ${KEEP_HISTORY_MESSAGE}`,
    confirmLabel: "Remplacer et générer",
    cancelLabel: "Annuler",
  };
}

/** Retire les blocs de code Markdown (```html … ```) qui entourent parfois le HTML produit, y compris à moitié reçus. */
export function cleanGeneratedHtml(raw: string): string {
  let text = raw.replace(/^\s+/, "");
  if (text.startsWith("```")) {
    const newline = text.indexOf("\n");
    // Ligne d'ouverture encore incomplète (« ```ht ») : rien à afficher pour l'instant.
    if (newline === -1) return "";
    text = text.slice(newline + 1);
  } else if (/^`{1,2}$/.test(text)) {
    return "";
  }
  return text.replace(/\s*`{1,3}\s*$/, "").trim();
}

function wordsLabel(words: number): string {
  return `${new Intl.NumberFormat("fr-FR").format(words)} ${words > 1 ? "mots" : "mot"}`;
}

/** « Rédaction en cours… 412 mots » ; sans texte reçu, pas de nombre. */
export function progressLabel(html: string): string {
  const words = countWordsInHtml(html);
  return words === 0 ? "Rédaction en cours…" : `Rédaction en cours… ${wordsLabel(words)}`;
}

/** Part de la longueur visée en dessous de laquelle un article terminé est signalé comme trop court. */
export const SHORT_ARTICLE_RATIO = 0.85;

/** Vrai quand l'article compte moins de `SHORT_ARTICLE_RATIO` de la cible du brief. Sans cible valide (absente, 0, négative) : faux. */
export function isShortArticle(words: number, targetWords: number | null | undefined): boolean {
  if (typeof targetWords !== "number" || !Number.isFinite(targetWords) || targetWords <= 0) return false;
  return words < targetWords * SHORT_ARTICLE_RATIO;
}

/**
 * État affiché à la fin d'une génération. Un texte sans aucun mot n'est jamais annoncé comme un succès ;
 * `truncated` : article incomplet (limite de longueur atteinte), le texte reçu est conservé.
 */
export function finishLabel(outcome: "done" | "stopped" | "truncated", html: string, targetWords?: number | null): string {
  const words = countWordsInHtml(html);
  const count = wordsLabel(words);
  if (outcome === "stopped") return words === 0 ? "Génération arrêtée avant le premier mot : rien n'a été conservé." : `Génération arrêtée : ${count} conservés.`;
  if (words === 0) return "Échec de la génération : aucun texte reçu. Relancez la génération.";
  if (outcome === "truncated") return `Article incomplet : ${count} reçus, la limite de longueur a été atteinte avant la fin.`;
  if (isShortArticle(words, targetWords)) {
    return `Article généré : ${count}, sous la longueur visée (${wordsLabel(targetWords as number)}). Sélectionnez un passage et utilisez « Développer la sélection », ou « Rédiger la suite », pour le compléter.`;
  }
  return `Article généré : ${count}.`;
}

/**
 * Statut de l'événement `error` envoyé par la route de génération pour un article INCOMPLET (limite de longueur
 * atteinte, texte reçu enregistré). Même valeur que `ARTICLE_INCOMPLETE_STATUS` de la route `generer`.
 */
export const ARTICLE_INCOMPLETE_STATUS = 413;

export interface GenerationErrorView {
  kind: "incomplete";
  title: string;
  message: string;
}

/** Erreur de génération à présenter à part : article incomplet. Nul pour toute autre erreur (encart d'erreur ordinaire). */
export function describeGenerationError(error: unknown): GenerationErrorView | null {
  if (!(error instanceof ApiError) || error.status !== ARTICLE_INCOMPLETE_STATUS) return null;
  const received = error.message.trim();
  const message = received ? readableMessage("redaction", error.status, received) : "L'article est incomplet : la limite de longueur a été atteinte avant la fin. Le texte reçu est conservé.";
  return { kind: "incomplete", title: "Article incomplet", message };
}

/** Devis d'une génération renvoyé par `GET …/generer`. */
export interface GenerationQuote {
  /** Coût maximal estimé, relance automatique comprise. */
  maxCostUsd: number;
  /** Coût maximal de la première tentative. */
  firstAttemptMaxCostUsd: number;
  remainingUsd: number | null;
  /** Message du refus quand le plafond mensuel ne permet pas l'appel ; nul sinon. */
  blocked: string | null;
}

const finiteOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Lit la réponse `{ quote }` ; nul si elle n'a pas la forme attendue (le devis est alors « indisponible »). */
export function parseGenerationQuote(payload: unknown): GenerationQuote | null {
  if (typeof payload !== "object" || payload === null) return null;
  const quote = (payload as Record<string, unknown>).quote;
  if (typeof quote !== "object" || quote === null) return null;
  const q = quote as Record<string, unknown>;
  const maxCostUsd = finiteOrNull(q.maxCostUsd);
  if (maxCostUsd === null) return null;
  return {
    maxCostUsd,
    firstAttemptMaxCostUsd: finiteOrNull(q.firstAttemptMaxCostUsd) ?? maxCostUsd,
    remainingUsd: finiteOrNull(q.remainingUsd),
    blocked: typeof q.blocked === "string" && q.blocked.trim() ? q.blocked.trim() : null,
  };
}

/** Montant « au plus » arrondi au centime SUPÉRIEUR (jamais sous l'estimation), au moins 0,01 $ pour un coût non nul. */
export function formatMaxUsd(value: number): string {
  const n = Number.isFinite(value) ? Math.max(0, value) : 0;
  const cents = n === 0 ? 0 : Math.max(1, Math.ceil(n * 100 - 1e-9));
  return formatDollars(cents / 100);
}

/* -------------------------------------------------------------------------- */
/* Devis dépassé au lancement (409 `cost_changed`)                             */
/* -------------------------------------------------------------------------- */

/** Erreur 409 `cost_changed` : le coût estimé au lancement dépasse le montant confirmé ; rien n'a été lancé ni facturé. */
export function isCostChangedError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409 && error.errorCode === "cost_changed";
}

/** Devis à jour joint au 409 `cost_changed` de la génération ; nul s'il manque ou s'il est illisible (il faut alors le relire). */
export function costChangedGenerationQuote(error: unknown): GenerationQuote | null {
  return isCostChangedError(error) ? parseGenerationQuote(error.body ?? null) : null;
}

/**
 * Message affiché quand le devis a changé entre la confirmation et le lancement. `next` : nouveau montant (déjà formaté),
 * `confirmed` : montant confirmé ; sans nouveau montant, un message général.
 */
export function costChangedMessage(next: string | null, confirmed: string | null): string {
  const tail = "Rien n'a été lancé ni facturé : relisez le devis puis confirmez à nouveau.";
  if (!next) return `Le coût estimé a changé depuis le devis. ${tail}`;
  if (!confirmed || confirmed === next) return `Le coût estimé a changé : ${next} au plus, légèrement au-dessus du montant confirmé. ${tail}`;
  return `Le coût estimé a changé : ${next} au plus au lieu de ${confirmed}. ${tail}`;
}

/** Message de la génération : montants du PREMIER appel (celui que le serveur compare au montant confirmé). */
export function generationCostChangedMessage(next: GenerationQuote | null, confirmedFirstAttemptUsd: number | null): string {
  return costChangedMessage(next ? formatMaxUsd(next.firstAttemptMaxCostUsd) : null, confirmedFirstAttemptUsd === null ? null : formatMaxUsd(confirmedFirstAttemptUsd));
}

/**
 * Enveloppe le flux de la génération : un 409 `cost_changed` (levé avant le premier fragment) est signalé à `onCostChanged`
 * puis relevé tel quel, pour que le flux se termine en erreur sans rien produire.
 */
export async function* watchCostChanged(source: AsyncIterable<string>, onCostChanged: (error: ApiError) => void): AsyncIterable<string> {
  try {
    yield* source;
  } catch (error) {
    if (isCostChangedError(error)) onCostChanged(error);
    throw error;
  }
}

export type QuoteState =
  | { status: "loading" }
  | {
      status: "ready";
      quote: GenerationQuote;
      /** Devis rechargé après un 409 `cost_changed` : message « Le coût estimé a changé : … ». */
      notice?: string;
    }
  | { status: "unavailable"; message: string }
  | { status: "demo" };

export interface ConfirmView {
  title: string;
  message: string;
  /** Ligne du coût estimé (ou de son calcul). */
  costLine: string;
  /** Reste du plafond, s'il est connu. */
  remainingLine: string | null;
  /** Refus à afficher (plafond insuffisant) ; le bouton de confirmation est alors désactivé. */
  blockedMessage: string | null;
  /** Le devis a changé depuis la dernière confirmation (409 `cost_changed`) : rien n'a été lancé. */
  noticeMessage: string | null;
  confirmLabel: string;
  confirmDisabled: boolean;
  cancelLabel: string;
}

/** Étape de confirmation avant toute génération : devis « au plus X $ », et avertissement si un texte va être remplacé. */
export function confirmView(input: { hasContent: boolean; quote: QuoteState }): ConfirmView {
  const replace = replaceWarning();
  const base = input.hasContent
    ? { title: replace.title, message: replace.message, action: replace.confirmLabel }
    : { title: "Générer l'article ?", message: "L'IA rédige l'article à partir du brief validé ; le texte apparaît au fil de l'eau dans l'éditeur.", action: "Confirmer et lancer" };
  const common = { title: base.title, message: base.message, cancelLabel: replace.cancelLabel };
  switch (input.quote.status) {
    case "loading":
      return { ...common, costLine: "Calcul du coût estimé…", remainingLine: null, blockedMessage: null, noticeMessage: null, confirmLabel: "Calcul du coût…", confirmDisabled: true };
    case "demo":
      return { ...common, costLine: "Démonstration : aucun appel payant.", remainingLine: null, blockedMessage: null, noticeMessage: null, confirmLabel: base.action, confirmDisabled: false };
    case "unavailable":
      return {
        ...common,
        costLine: `Coût estimé indisponible (${input.quote.message}). Le plafond mensuel reste contrôlé juste avant l'appel.`,
        remainingLine: null,
        blockedMessage: null,
        noticeMessage: null,
        confirmLabel: base.action,
        confirmDisabled: false,
      };
    case "ready": {
      const { quote } = input.quote;
      const max = formatMaxUsd(quote.maxCostUsd);
      return {
        ...common,
        costLine:
          quote.maxCostUsd > quote.firstAttemptMaxCostUsd
            ? `Coût estimé : au plus ${max} (dont ${formatMaxUsd(quote.firstAttemptMaxCostUsd)} au plus pour le premier appel ; le second n'a lieu que si l'IA ne renvoie aucun texte).`
            : `Coût estimé : au plus ${max}.`,
        remainingLine: quote.remainingUsd === null ? null : `Reste du plafond : ${formatDollars(quote.remainingUsd)} ce mois-ci.`,
        blockedMessage: quote.blocked,
        noticeMessage: input.quote.notice ?? null,
        confirmLabel: `${base.action} (${max} au plus)`,
        confirmDisabled: quote.blocked !== null,
      };
    }
  }
}

export interface ProgressEmitter {
  /** Transmet `html` s'il s'est écoulé assez de temps depuis le dernier envoi. */
  push(html: string): void;
  /** Transmet le dernier texte reçu s'il n'a pas encore été envoyé. */
  flush(): void;
}

/** Limite la cadence d'envoi du texte cumulé. `now` est injectable pour les tests. */
export function createProgressEmitter(emit: (html: string) => void, intervalMs = PROGRESS_INTERVAL_MS, now: () => number = Date.now): ProgressEmitter {
  let lastAt = Number.NEGATIVE_INFINITY;
  let pending: string | null = null;
  return {
    push(html) {
      const t = now();
      if (t - lastAt >= intervalMs) {
        lastAt = t;
        pending = null;
        emit(html);
      } else {
        pending = html;
      }
    },
    flush() {
      if (pending === null) return;
      const html = pending;
      pending = null;
      lastAt = now();
      emit(html);
    },
  };
}
