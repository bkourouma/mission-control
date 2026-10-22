import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { buildPlainIndex, collectTextBlocks, highlightRanges, type HighlightInput } from "./editor-logic";

/**
 * Surlignage des phrases liées aux sujets du brief.
 *
 * Le surlignage est une simple décoration d'affichage : il ne modifie jamais le contenu du document, ne crée aucune
 * entrée d'historique et n'apparaît pas dans le HTML enregistré. Les positions reçues sont des décalages dans le texte brut
 * `htmlToText(editor.getHTML())` ; `editor-logic.ts` les convertit en positions du document.
 */

interface HighlightMeta {
  highlights: readonly HighlightInput[];
  show: boolean;
}

interface HighlightState extends HighlightMeta {
  decorations: DecorationSet;
}

export const highlightPluginKey = new PluginKey<HighlightState>("topicHighlights");

function buildDecorations(doc: ProseMirrorNode, highlights: readonly HighlightInput[], show: boolean): DecorationSet {
  if (!show || highlights.length === 0) return DecorationSet.empty;
  const index = buildPlainIndex(collectTextBlocks(doc));
  const decorations = highlightRanges(index, highlights).map((range) =>
    Decoration.inline(range.from, range.to, { class: "topic-highlight", style: `background-color: ${range.color};` }),
  );
  return DecorationSet.create(doc, decorations);
}

export const HighlightExtension = Extension.create({
  name: "topicHighlights",

  addProseMirrorPlugins() {
    return [
      new Plugin<HighlightState>({
        key: highlightPluginKey,
        state: {
          init: () => ({ highlights: [], show: false, decorations: DecorationSet.empty }),
          apply(tr, value) {
            const meta = tr.getMeta(highlightPluginKey) as HighlightMeta | undefined;
            if (meta) {
              return { ...meta, decorations: buildDecorations(tr.doc, meta.highlights, meta.show) };
            }
            if (tr.docChanged) {
              // Entre deux calculs de notes, les décorations suivent les modifications du texte.
              return { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) };
            }
            return value;
          },
        },
        props: {
          decorations(state) {
            return highlightPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

/** Remplace la liste des surlignages (ou les masque avec `show: false`) sans toucher au contenu ni à l'historique. */
export function setEditorHighlights(editor: Editor, highlights: readonly HighlightInput[], show: boolean): void {
  if (editor.isDestroyed || !editor.isInitialized) return;
  const meta: HighlightMeta = { highlights, show };
  editor.view.dispatch(editor.state.tr.setMeta(highlightPluginKey, meta).setMeta("addToHistory", false));
}
