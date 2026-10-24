/**
 * Application d'une proposition acceptée dans l'éditeur. Fonction pure par rapport à l'éditeur : elle ne dépend que de la
 * poignée `ArticleEditorHandle` (réduite à ce qu'elle utilise), donc testable avec un faux éditeur.
 *
 * Piège : `selectOriginalityRange` compare `expectedText` au texte brut COMPLET de l'éditeur (pas au seul passage). On lui
 * passe donc le texte vivant entier, après avoir vérifié nous-mêmes que le passage visé est toujours celui du relevé.
 */
import { htmlToText } from "@/lib/seo/writing/types";
import type { RewriteApplyChange } from "./rewrite-api";

export interface RewriteEditorHandle {
  getHTML(): string;
  selectOriginalityRange(range: { start: number; end: number; expectedText: string }): boolean;
  replaceSelection(text: string): void;
}

/**
 * Remplace `[start, end[` du texte brut par `replacement`. Faux (rien n'est modifié) si le texte à cet endroit n'est plus
 * `change.expectedText` ou si l'éditeur ne retrouve pas la plage.
 */
export function applyRewriteChange(editor: RewriteEditorHandle, change: RewriteApplyChange): boolean {
  const live = htmlToText(editor.getHTML());
  if (live.slice(change.start, change.end) !== change.expectedText) return false;
  if (!editor.selectOriginalityRange({ start: change.start, end: change.end, expectedText: live })) return false;
  editor.replaceSelection(change.replacement);
  return true;
}
