"use client";

import type { Editor } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { MAX_CONTEXT_LENGTH, MAX_SELECTION_LENGTH } from "@/lib/seo/writing/types";
import { cn } from "@/lib/utils";
import type { EditorSelection } from "./api-types";
import {
  buildPlainIndex,
  clampText,
  collectTextBlocks,
  contextAround,
  isAllowedLinkHref,
  locateText,
  plainRangeToPositions,
  htmlForInsertion,
  type HighlightSource,
} from "./editor-logic";
import { EditorToolbar } from "./editor-toolbar";
import { HighlightExtension, setEditorHighlights } from "./highlight-extension";
import { originalityRangeOf, type OriginalityHighlightSource } from "./originality/highlight-logic";
import { OriginalityHighlightExtension, setOriginalityHighlights } from "./originality/originality-highlight-extension";

/** Commandes que l'écran peut donner à l'éditeur (restauration d'une version, flux de génération, propositions de l'IA). */
export interface ArticleEditorHandle {
  getHTML(): string;
  /** Remplace tout le contenu, sans déclencher `onChange` (l'appelant connaît déjà le nouveau texte). */
  setContent(html: string): void;
  /**
   * Remplace tout le contenu par ce HTML ET prévient l'écran (`onChange`) : pour une modification voulue par l'utilisateur
   * (insertion d'un lien interne). Elle reste annulable avec « Annuler » de l'éditeur. Faux si l'éditeur n'est pas prêt.
   */
  applyHtml(html: string): boolean;
  /** Sélectionne un passage (texte du bloc `blockIndex`, à défaut n'importe où dans le texte) et le fait défiler dans la vue ; faux s'il est introuvable. */
  showPassage(passage: { blockIndex: number; text: string }): boolean;
  /** Remplace la sélection par un texte brut (paragraphes séparés par une ligne vide) ou, si `options.html` est fourni, par ce HTML. */
  replaceSelection(text: string, options?: { html?: string }): void;
  /** Insère un texte brut (ou `options.html`) dans de nouveaux blocs, juste après le bloc qui contient la fin de la sélection. */
  insertAfterSelection(text: string, options?: { html?: string }): void;
  /** Sélectionne la première occurrence du texte, la fait défiler dans la vue ; faux si le texte est introuvable. */
  focusText(text: string): boolean;
  /** Sélectionne un passage repris (décalages dans le texte brut analysé) et le fait défiler dans la vue ; faux si le texte a changé depuis le relevé. */
  selectOriginalityRange(range: { start: number; end: number; expectedText: string }): boolean;
}

export interface ArticleEditorProps {
  /** Contenu HTML au montage. Les changements venus de l'extérieur passent par `handle.setContent`. */
  content: string;
  /** HTML complet à chaque modification faite dans l'éditeur (pas pour `setContent`). */
  onChange: (html: string) => void;
  /** `null` quand la sélection est vide. */
  onSelectionChange?: (selection: EditorSelection | null) => void;
  /** Analyse des notes dont on tire les phrases à surligner ; `null` : aucun surlignage. */
  highlights?: HighlightSource | null;
  /** Passages repris à surligner (onglet Originalité) ; `null` : aucun. */
  originalityHighlights?: OriginalityHighlightSource | null;
  showHighlights: boolean;
  /** Faux : lecture seule (pendant une génération). */
  editable?: boolean;
  placeholder?: string;
  className?: string;
}

/** Espaces et retours à la ligne compressés en une espace, sans espace aux extrémités. */
function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function createExtensions(placeholder: string) {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: false,
        protocols: ["http", "https"],
        // Pas de target ni de rel ajoutés d'office : ce sont des choix éditoriaux, pas ceux de l'éditeur.
        HTMLAttributes: { target: null, rel: null, class: null },
        // http(s) et liens internes déjà présents dans le contenu ; javascript:, data:, etc. sont refusés.
        isAllowedUri: (url) => isAllowedLinkHref(url),
      },
    }),
    Placeholder.configure({ placeholder }),
    HighlightExtension,
    OriginalityHighlightExtension,
  ];
}

/** Calcule la sélection transmise aux commandes IA (texte et paragraphes alentour, sans HTML, bornés). */
function readSelection(editor: Editor): EditorSelection | null {
  const { doc, selection } = editor.state;
  if (selection.empty) return null;
  const text = clampText(doc.textBetween(selection.from, selection.to, "\n"), MAX_SELECTION_LENGTH);
  if (!text.trim()) return null;
  const context = contextAround(collectTextBlocks(doc), { from: selection.from, to: selection.to }, MAX_CONTEXT_LENGTH);
  return { text, context };
}

// Classes de mise en forme du contenu (le thème sombre est forcé : jetons du thème uniquement).
const CONTENT_CLASSES = cn(
  "[&_.ProseMirror]:mx-auto [&_.ProseMirror]:min-h-[28rem] [&_.ProseMirror]:max-w-[40rem] [&_.ProseMirror]:px-4 [&_.ProseMirror]:py-5 sm:[&_.ProseMirror]:px-8 sm:[&_.ProseMirror]:py-8 [&_.ProseMirror]:text-base [&_.ProseMirror]:leading-8 [&_.ProseMirror]:outline-none",
  "[&_.ProseMirror_h2]:mt-6 [&_.ProseMirror_h2]:mb-2 [&_.ProseMirror_h2]:text-xl [&_.ProseMirror_h2]:font-semibold [&_.ProseMirror_h2]:text-balance",
  "[&_.ProseMirror_h3]:mt-5 [&_.ProseMirror_h3]:mb-2 [&_.ProseMirror_h3]:text-lg [&_.ProseMirror_h3]:font-semibold [&_.ProseMirror_h3]:text-balance",
  "[&_.ProseMirror_p]:my-4",
  "[&_.ProseMirror_ul]:my-3 [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-6",
  "[&_.ProseMirror_ol]:my-3 [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-6",
  "[&_.ProseMirror_li_p]:my-1",
  "[&_.ProseMirror_a]:text-primary [&_.ProseMirror_a]:underline [&_.ProseMirror_a]:underline-offset-2",
  "[&_.ProseMirror_.topic-highlight]:rounded-sm [&_.ProseMirror_.topic-highlight]:text-foreground",
  "[&_.ProseMirror_.originality-highlight]:rounded-sm [&_.ProseMirror_.originality-highlight]:bg-warning/25 [&_.ProseMirror_.originality-highlight]:text-foreground [&_.ProseMirror_.originality-highlight]:underline [&_.ProseMirror_.originality-highlight]:decoration-warning [&_.ProseMirror_.originality-highlight]:decoration-dotted [&_.ProseMirror_.originality-highlight]:underline-offset-4",
  "[&_.ProseMirror_p.is-editor-empty:first-child]:before:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child]:before:float-left [&_.ProseMirror_p.is-editor-empty:first-child]:before:h-0 [&_.ProseMirror_p.is-editor-empty:first-child]:before:text-muted-foreground [&_.ProseMirror_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
);

/**
 * Éditeur de l'article (TipTap). Il est piloté de l'extérieur par son `ref` (`ArticleEditorHandle`).
 * `immediatelyRender: false` : l'éditeur est créé après le premier rendu, pour éviter un décalage entre le rendu serveur
 * et le navigateur ; en attendant, un cadre vide de même hauteur est affiché.
 */
export const ArticleEditor = forwardRef<ArticleEditorHandle, ArticleEditorProps>(function ArticleEditor(
  { content, onChange, onSelectionChange, highlights, originalityHighlights, showHighlights, editable = true, placeholder = "Commencez à écrire, ou générez l'article depuis le brief…", className },
  ref,
) {
  const onChangeRef = useRef(onChange);
  const onSelectionRef = useRef(onSelectionChange);
  const lastSelectionKey = useRef<string>("");
  // Contenu demandé avant que l'éditeur n'existe (rare : l'éditeur est créé juste après le montage).
  const pendingContent = useRef<string | null>(null);
  const [initialContent] = useState(content);
  const [extensions] = useState(() => createExtensions(placeholder));

  useEffect(() => {
    onChangeRef.current = onChange;
    onSelectionRef.current = onSelectionChange;
  });

  function reportSelection(editor: Editor) {
    const selection = readSelection(editor);
    const key = selection ? `${editor.state.selection.from}:${editor.state.selection.to}:${selection.text}` : "";
    if (key === lastSelectionKey.current) return;
    lastSelectionKey.current = key;
    onSelectionRef.current?.(selection);
  }

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editable,
    content: initialContent,
    extensions,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Texte de l'article",
        spellcheck: "true",
        lang: "fr",
      },
      // Le curseur reste visible entre la barre d'outils collante et la barre basse (« Notes et outils »).
      scrollThreshold: { top: 120, bottom: 150, left: 0, right: 0 },
      scrollMargin: { top: 120, bottom: 150, left: 0, right: 0 },
    },
    onUpdate: ({ editor: current }) => {
      onChangeRef.current(current.getHTML());
    },
    onSelectionUpdate: ({ editor: current }) => reportSelection(current),
  });

  useEffect(() => {
    if (!editor || pendingContent.current === null) return;
    editor.commands.setContent(pendingContent.current, { emitUpdate: false });
    pendingContent.current = null;
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.isEditable !== editable) editor.setEditable(editable, false);
  }, [editor, editable]);

  useEffect(() => {
    if (editor) setEditorHighlights(editor, highlights ?? null, showHighlights);
  }, [editor, highlights, showHighlights]);

  useEffect(() => {
    if (editor) setOriginalityHighlights(editor, originalityHighlights ?? null);
  }, [editor, originalityHighlights]);

  useImperativeHandle(
    ref,
    () => ({
      getHTML: () => editor?.getHTML() ?? pendingContent.current ?? initialContent,
      setContent: (html) => {
        if (!editor || editor.isDestroyed) {
          pendingContent.current = html;
          return;
        }
        editor.commands.setContent(html, { emitUpdate: false });
        reportSelection(editor);
      },
      applyHtml: (html) => {
        if (!editor || editor.isDestroyed) return false;
        return editor.chain().setContent(html, { emitUpdate: true }).run();
      },
      showPassage: ({ blockIndex, text }) => {
        if (!editor || editor.isDestroyed) return false;
        const needle = collapseSpaces(text);
        if (!needle) return false;
        const block = collectTextBlocks(editor.state.doc)[blockIndex];
        // Dans le bloc visé si les espaces y sont simples (mêmes décalages que le texte du bloc) ; sinon, recherche dans tout le texte.
        const at = block && collapseSpaces(block.text) === block.text.trim() ? block.text.indexOf(needle) : -1;
        if (block && at >= 0) {
          return editor.chain().setTextSelection({ from: block.pos + at, to: block.pos + at + needle.length }).focus().scrollIntoView().run();
        }
        const index = buildPlainIndex(collectTextBlocks(editor.state.doc));
        const found = locateText(index, needle, 0);
        const range = found ? plainRangeToPositions(index, found.start, found.end) : null;
        if (!range) return false;
        return editor.chain().setTextSelection(range).focus().scrollIntoView().run();
      },
      replaceSelection: (text, options) => {
        if (!editor || editor.isDestroyed) return;
        const html = htmlForInsertion(text, options?.html, true);
        if (!html) return;
        const { from, to } = editor.state.selection;
        editor.chain().focus().insertContentAt({ from, to }, html).run();
      },
      insertAfterSelection: (text, options) => {
        if (!editor || editor.isDestroyed) return;
        const html = htmlForInsertion(text, options?.html, false);
        if (!html) return;
        const { to } = editor.state.selection;
        const $to = editor.state.doc.resolve(to);
        // Après le bloc de premier niveau qui contient la fin de la sélection (pas au milieu d'un paragraphe ou d'une liste).
        const position = $to.depth >= 1 ? $to.after(1) : to;
        editor.chain().focus().insertContentAt(position, html).run();
      },
      focusText: (text) => {
        if (!editor || editor.isDestroyed) return false;
        const index = buildPlainIndex(collectTextBlocks(editor.state.doc));
        const found = locateText(index, text, 0);
        if (!found) return false;
        const range = plainRangeToPositions(index, found.start, found.end);
        if (!range) return false;
        return editor.chain().setTextSelection(range).focus().scrollIntoView().run();
      },
      selectOriginalityRange: (target) => {
        if (!editor || editor.isDestroyed) return false;
        const range = originalityRangeOf(target, collectTextBlocks(editor.state.doc));
        if (!range) return false;
        return editor.chain().setTextSelection(range).focus().scrollIntoView().run();
      },
    }),
    [editor, initialContent],
  );

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      {/* Sous 1024 px, la barre « Menu SEO » (shell/seo-nav) occupe le haut : 45 px, 57 px au doigt, plus l'encoche. */}
      <div className="sticky top-0 z-10 -mx-1 bg-background/95 px-1 py-1 backdrop-blur max-lg:top-[calc(env(safe-area-inset-top)+45px)] max-lg:pointer-coarse:top-[calc(env(safe-area-inset-top)+57px)] supports-[backdrop-filter]:bg-background/80">
        <EditorToolbar editor={editor} disabled={!editable} />
      </div>
      <div className={cn("min-w-0 rounded-xl border border-border bg-card focus-within:ring-2 focus-within:ring-ring/50", !editable && "opacity-90")}>
        {editor ? (
          <EditorContent editor={editor} className={CONTENT_CLASSES} />
        ) : (
          <div aria-hidden className="min-h-[28rem] animate-pulse rounded-xl bg-muted/30" />
        )}
      </div>
    </div>
  );
});
