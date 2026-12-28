import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { collectTextBlocks } from "../editor-logic";
import { originalityEditorRanges, originalityParaphraseRanges, type OriginalityHighlightSource } from "./highlight-logic";

/**
 * Surlignage des passages « repris » de l'onglet Originalité.
 *
 * Simple décoration d'affichage : jamais de modification du contenu, aucune entrée d'historique, absent du HTML enregistré.
 * Indépendant du surlignage des sujets (`highlight-extension.ts`).
 */

interface OriginalityMeta {
  source: OriginalityHighlightSource | null;
}

interface OriginalityState extends OriginalityMeta {
  decorations: DecorationSet;
}

/** Teinte « info » translucide + soulignement ondulé : lisible en thème clair et sombre, distinct de l'ambre des passages repris. */
export const PARAPHRASE_STYLE =
  "background-color: color-mix(in srgb, var(--info) 22%, transparent); text-decoration: underline wavy var(--info); text-underline-offset: 3px;";

export const originalityHighlightPluginKey = new PluginKey<OriginalityState>("originalityHighlights");

export function buildOriginalityDecorations(doc: ProseMirrorNode, source: OriginalityHighlightSource | null): DecorationSet {
  if (!source || (source.passages.length === 0 && (source.paraphrases ?? []).length === 0)) return DecorationSet.empty;
  const blocks = collectTextBlocks(doc);
  const decorations = [
    ...originalityEditorRanges(source, blocks).map((range) =>
      Decoration.inline(range.from, range.to, { class: "originality-highlight", "data-originality": "1" }),
    ),
    ...originalityParaphraseRanges(source, blocks).map((range) =>
      Decoration.inline(range.from, range.to, {
        class: "originality-paraphrase",
        "data-originality": "paraphrase",
        style: PARAPHRASE_STYLE,
      }),
    ),
  ];
  return decorations.length === 0 ? DecorationSet.empty : DecorationSet.create(doc, decorations);
}

export function createOriginalityHighlightPlugin(): Plugin<OriginalityState> {
  return new Plugin<OriginalityState>({
    key: originalityHighlightPluginKey,
    state: {
      init: () => ({ source: null, decorations: DecorationSet.empty }),
      apply(tr, value) {
        const meta = tr.getMeta(originalityHighlightPluginKey) as OriginalityMeta | undefined;
        if (meta) return { source: meta.source, decorations: buildOriginalityDecorations(tr.doc, meta.source) };
        if (tr.docChanged) return { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) };
        return value;
      },
    },
    props: {
      decorations(state) {
        return originalityHighlightPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
      },
    },
  });
}

export const OriginalityHighlightExtension = Extension.create({
  name: "originalityHighlights",
  addProseMirrorPlugins() {
    return [createOriginalityHighlightPlugin()];
  },
});

/** Remplace les passages surlignés (`null` : aucun) sans toucher au contenu ni à l'historique. */
export function setOriginalityHighlights(editor: Editor, source: OriginalityHighlightSource | null): void {
  if (editor.isDestroyed || !editor.isInitialized) return;
  const meta: OriginalityMeta = { source };
  editor.view.dispatch(editor.state.tr.setMeta(originalityHighlightPluginKey, meta).setMeta("addToHistory", false));
}
