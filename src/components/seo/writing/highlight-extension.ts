import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { collectTextblocks, topicEditorRanges, type HighlightSource } from "./editor-logic";
import { topicColorByIndex } from "./topic-colors";

/**
 * Surlignage des phrases liées aux sujets du brief.
 *
 * Le surlignage est une simple décoration d'affichage : il ne modifie jamais le contenu du document, ne crée aucune
 * entrée d'historique et n'apparaît pas dans le HTML enregistré. Les plages viennent de l'analyse des notes (numéro de bloc
 * et position dans le bloc) ; `editor-logic.ts` les convertit en positions du document et écarte les blocs dont le texte
 * ne correspond plus à l'analyse.
 */

interface HighlightMeta {
  source: HighlightSource | null;
  show: boolean;
}

interface HighlightState extends HighlightMeta {
  decorations: DecorationSet;
}

export const highlightPluginKey = new PluginKey<HighlightState>("topicHighlights");

function buildDecorations(doc: ProseMirrorNode, source: HighlightSource | null, show: boolean): DecorationSet {
  if (!show || !source || source.ranges.length === 0) return DecorationSet.empty;
  const decorations = topicEditorRanges(source, collectTextblocks(doc)).map((range) =>
    Decoration.inline(range.from, range.to, {
      class: "topic-highlight",
      style: `background-color: ${topicColorByIndex(range.colorIndex).highlight};`,
    }),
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
          init: () => ({ source: null, show: false, decorations: DecorationSet.empty }),
          apply(tr, value) {
            const meta = tr.getMeta(highlightPluginKey) as HighlightMeta | undefined;
            if (meta) {
              return { ...meta, decorations: buildDecorations(tr.doc, meta.source, meta.show) };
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

/** Remplace les surlignages (ou les masque avec `show: false`) sans toucher au contenu ni à l'historique. */
export function setEditorHighlights(editor: Editor, source: HighlightSource | null, show: boolean): void {
  if (editor.isDestroyed || !editor.isInitialized) return;
  const meta: HighlightMeta = { source, show };
  editor.view.dispatch(editor.state.tr.setMeta(highlightPluginKey, meta).setMeta("addToHistory", false));
}
