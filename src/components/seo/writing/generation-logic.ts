import { countWordsInHtml } from "@/lib/seo/writing/types";

/** Logique pure du panneau de génération d'article : activation, cadence, nettoyage du HTML, textes. */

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

export function finishLabel(outcome: "done" | "stopped", html: string): string {
  const count = wordsLabel(countWordsInHtml(html));
  return outcome === "done" ? `Article généré : ${count}.` : `Génération arrêtée : ${count} conservés.`;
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
