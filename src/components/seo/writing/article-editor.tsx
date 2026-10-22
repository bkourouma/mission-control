"use client";

import type { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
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
  textToHtml,
  textToInlineHtml,
  type HighlightInput,
} from "./editor-logic";
import { EditorToolbar } from "./editor-toolbar";
import { HighlightExtension, setEditorHighlights } from "./highlight-extension";

/** Commandes que l'écran peut donner à l'éditeur (restauration d'une version, flux de génération, propositions de l'IA). */
export interface ArticleEditorHandle {
  getHTML(): string;
  /** Remplace tout le contenu, sans déclencher `onChange` (l'appelant connaît déjà le nouveau texte). */
  setContent(html: string): void;
  /** Remplace la sélection par un texte brut (paragraphes séparés par une ligne vide). */
  replaceSelection(text: string): void;
  /** Insère un texte brut dans de nouveaux paragraphes, juste après le bloc qui contient la fin de la sélection. */
  insertAfterSelection(text: string): void;
  /** Sélectionne la première occurrence du texte, la fait défiler dans la vue ; faux si le texte est introuvable. */
  focusText(text: string): boolean;
}

export interface ArticleEditorProps {
  /** Contenu HTML au montage. Les changements venus de l'extérieur passent par `handle.setContent`. */
  content: string;
  /** HTML complet à chaque modification faite dans l'éditeur (pas pour `setContent`). */
  onChange: (html: string) => void;
  /** `null` quand la sélection est vide. */
  onSelectionChange?: (selection: EditorSelection | null) => void;
  /** Phrases à surligner : décalages dans `htmlToText(html)`. */
  highlights?: ReadonlyArray<HighlightInput>;
  showHighlights: boolean;
  /** Faux : lecture seule (pendant une génération). */
  editable?: boolean;
  placeholder?: string;
  className?: string;
}

const EMPTY_HIGHLIGHTS: ReadonlyArray<HighlightInput> = [];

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
    Image.configure({ inline: false, allowBase64: false }),
    HighlightExtension,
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
  "[&_.ProseMirror]:min-h-[24rem] [&_.ProseMirror]:px-4 [&_.ProseMirror]:py-3 [&_.ProseMirror]:text-[15px] [&_.ProseMirror]:leading-7 [&_.ProseMirror]:outline-none",
  "[&_.ProseMirror_h2]:mt-6 [&_.ProseMirror_h2]:mb-2 [&_.ProseMirror_h2]:text-xl [&_.ProseMirror_h2]:font-semibold [&_.ProseMirror_h2]:text-balance",
  "[&_.ProseMirror_h3]:mt-5 [&_.ProseMirror_h3]:mb-2 [&_.ProseMirror_h3]:text-lg [&_.ProseMirror_h3]:font-semibold [&_.ProseMirror_h3]:text-balance",
  "[&_.ProseMirror_p]:my-3",
  "[&_.ProseMirror_ul]:my-3 [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-6",
  "[&_.ProseMirror_ol]:my-3 [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-6",
  "[&_.ProseMirror_li_p]:my-1",
  "[&_.ProseMirror_a]:text-primary [&_.ProseMirror_a]:underline [&_.ProseMirror_a]:underline-offset-2",
  "[&_.ProseMirror_img]:my-3 [&_.ProseMirror_img]:h-auto [&_.ProseMirror_img]:max-w-full [&_.ProseMirror_img]:rounded-md",
  "[&_.ProseMirror_img.ProseMirror-selectednode]:outline-2 [&_.ProseMirror_img.ProseMirror-selectednode]:outline-ring",
  "[&_.ProseMirror_.topic-highlight]:rounded-sm [&_.ProseMirror_.topic-highlight]:text-foreground",
  "[&_.ProseMirror_p.is-editor-empty:first-child]:before:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child]:before:float-left [&_.ProseMirror_p.is-editor-empty:first-child]:before:h-0 [&_.ProseMirror_p.is-editor-empty:first-child]:before:text-muted-foreground [&_.ProseMirror_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
);

/**
 * Éditeur de l'article (TipTap). Il est piloté de l'extérieur par son `ref` (`ArticleEditorHandle`).
 * `immediatelyRender: false` : l'éditeur est créé après le premier rendu, pour éviter un décalage entre le rendu serveur
 * et le navigateur ; en attendant, un cadre vide de même hauteur est affiché.
 */
export const ArticleEditor = forwardRef<ArticleEditorHandle, ArticleEditorProps>(function ArticleEditor(
  { content, onChange, onSelectionChange, highlights, showHighlights, editable = true, placeholder = "Commencez à écrire, ou générez l'article depuis le brief…", className },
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
    if (editor) setEditorHighlights(editor, highlights ?? EMPTY_HIGHLIGHTS, showHighlights);
  }, [editor, highlights, showHighlights]);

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
      replaceSelection: (text) => {
        if (!editor || editor.isDestroyed) return;
        const inline = textToInlineHtml(text);
        const html = inline ?? textToHtml(text);
        if (!html) return;
        const { from, to } = editor.state.selection;
        editor.chain().focus().insertContentAt({ from, to }, html).run();
      },
      insertAfterSelection: (text) => {
        if (!editor || editor.isDestroyed) return;
        const html = textToHtml(text);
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
    }),
    [editor, initialContent],
  );

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <EditorToolbar editor={editor} disabled={!editable} />
      <div className={cn("min-w-0 rounded-xl border border-border bg-card focus-within:ring-2 focus-within:ring-ring/50", !editable && "opacity-90")}>
        {editor ? (
          <EditorContent editor={editor} className={CONTENT_CLASSES} />
        ) : (
          <div aria-hidden className="min-h-[24rem] animate-pulse rounded-xl bg-muted/30" />
        )}
      </div>
    </div>
  );
});
