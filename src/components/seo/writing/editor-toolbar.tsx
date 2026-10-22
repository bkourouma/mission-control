"use client";

import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { Bold, Heading2, Heading3, Italic, Link2, List, ListOrdered, Redo2, Undo2, Unlink } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { parseLinkInput } from "./editor-logic";

interface ToolbarState {
  bold: boolean;
  italic: boolean;
  h2: boolean;
  h3: boolean;
  bulletList: boolean;
  orderedList: boolean;
  link: boolean;
  linkHref: string;
  selectionEmpty: boolean;
  image: boolean;
  imageAlt: string;
  canUndo: boolean;
  canRedo: boolean;
}

const EMPTY_STATE: ToolbarState = {
  bold: false,
  italic: false,
  h2: false,
  h3: false,
  bulletList: false,
  orderedList: false,
  link: false,
  linkHref: "",
  selectionEmpty: true,
  image: false,
  imageAlt: "",
  canUndo: false,
  canRedo: false,
};

function readState(editor: Editor | null): ToolbarState {
  if (!editor || editor.isDestroyed || !editor.isInitialized) return EMPTY_STATE;
  return {
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    h2: editor.isActive("heading", { level: 2 }),
    h3: editor.isActive("heading", { level: 3 }),
    bulletList: editor.isActive("bulletList"),
    orderedList: editor.isActive("orderedList"),
    link: editor.isActive("link"),
    linkHref: (editor.getAttributes("link").href as string | undefined) ?? "",
    selectionEmpty: editor.state.selection.empty,
    image: editor.isActive("image"),
    imageAlt: (editor.getAttributes("image").alt as string | undefined) ?? "",
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
  };
}

function ToolButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  /** `undefined` pour une action sans état (annuler, rétablir). */
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant={pressed ? "secondary" : "ghost"}
      size="icon"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      // Garde la sélection du texte dans l'éditeur : le bouton ne prend pas le focus à la souris.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("shrink-0 pointer-coarse:size-10", pressed && "ring-1 ring-ring/60")}
    >
      {children}
    </Button>
  );
}

function Separator() {
  return <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />;
}

/**
 * Barre d'outils de l'éditeur : gras, italique, titres 2 et 3, listes, lien (http(s) seulement), annuler et rétablir.
 * Sur téléphone, la barre défile horizontalement dans son propre conteneur. Sans éditeur (chargement), les boutons sont désactivés.
 */
export function EditorToolbar({ editor, disabled = false, className }: { editor: Editor | null; disabled?: boolean; className?: string }) {
  const state = useEditorState({ editor, selector: ({ editor: current }) => readState(current) }) ?? EMPTY_STATE;
  const off = disabled || !editor;
  const [linkOpen, setLinkOpen] = useState(false);
  const [href, setHref] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const linkFieldId = useId();
  const altFieldId = useId();

  function openLink() {
    if (!editor) return;
    setHref(state.linkHref);
    setLinkError(null);
    setLinkOpen(true);
  }

  function closeLink() {
    setLinkOpen(false);
    setLinkError(null);
    editor?.commands.focus();
  }

  function applyLink(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const parsed = parseLinkInput(href);
    if (!parsed.ok) {
      setLinkError(parsed.error);
      return;
    }
    if (state.selectionEmpty && !state.link) {
      setLinkError("Sélectionnez d'abord le texte à transformer en lien.");
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: parsed.url }).run();
    setLinkOpen(false);
    setLinkError(null);
  }

  function removeLink() {
    editor?.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkOpen(false);
    setLinkError(null);
  }

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <div
        role="toolbar"
        aria-label="Mise en forme du texte"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-card p-1 [scrollbar-width:thin]"
      >
        <ToolButton label="Gras" pressed={state.bold} disabled={off} onClick={() => editor?.chain().focus().toggleBold().run()}>
          <Bold aria-hidden />
        </ToolButton>
        <ToolButton label="Italique" pressed={state.italic} disabled={off} onClick={() => editor?.chain().focus().toggleItalic().run()}>
          <Italic aria-hidden />
        </ToolButton>
        <Separator />
        <ToolButton label="Titre de niveau 2" pressed={state.h2} disabled={off} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}>
          <Heading2 aria-hidden />
        </ToolButton>
        <ToolButton label="Titre de niveau 3" pressed={state.h3} disabled={off} onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}>
          <Heading3 aria-hidden />
        </ToolButton>
        <Separator />
        <ToolButton label="Liste à puces" pressed={state.bulletList} disabled={off} onClick={() => editor?.chain().focus().toggleBulletList().run()}>
          <List aria-hidden />
        </ToolButton>
        <ToolButton label="Liste numérotée" pressed={state.orderedList} disabled={off} onClick={() => editor?.chain().focus().toggleOrderedList().run()}>
          <ListOrdered aria-hidden />
        </ToolButton>
        <Separator />
        <ToolButton label="Lien" pressed={state.link || linkOpen} disabled={off} onClick={() => (linkOpen ? closeLink() : openLink())}>
          <Link2 aria-hidden />
        </ToolButton>
        <ToolButton label="Retirer le lien" disabled={off || !state.link} onClick={removeLink}>
          <Unlink aria-hidden />
        </ToolButton>
        <Separator />
        <ToolButton label="Annuler" disabled={off || !state.canUndo} onClick={() => editor?.chain().focus().undo().run()}>
          <Undo2 aria-hidden />
        </ToolButton>
        <ToolButton label="Rétablir" disabled={off || !state.canRedo} onClick={() => editor?.chain().focus().redo().run()}>
          <Redo2 aria-hidden />
        </ToolButton>
      </div>

      {linkOpen && !off && (
        <form onSubmit={applyLink} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-2 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor={linkFieldId} className="block text-xs text-muted-foreground">
              Adresse du lien (http:// ou https://)
            </label>
            <Input
              id={linkFieldId}
              type="url"
              inputMode="url"
              autoFocus
              autoComplete="off"
              placeholder="https://exemple.fr/page"
              value={href}
              onChange={(e) => {
                setHref(e.target.value);
                setLinkError(null);
              }}
              aria-invalid={linkError ? true : undefined}
              aria-describedby={linkError ? `${linkFieldId}-error` : undefined}
              className="pointer-coarse:h-10"
            />
            {linkError && (
              <p id={`${linkFieldId}-error`} role="alert" className="text-xs text-destructive">
                {linkError}
              </p>
            )}
          </div>
          <div className="flex shrink-0 gap-2 sm:pt-5">
            <Button type="submit" size="default">
              Appliquer
            </Button>
            <Button type="button" variant="outline" onClick={closeLink}>
              Annuler
            </Button>
          </div>
        </form>
      )}

      {state.image && !off && (
        <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card p-2">
          <label htmlFor={altFieldId} className="text-xs text-muted-foreground">
            Texte alternatif de l&apos;image (décrit l&apos;image aux lecteurs d&apos;écran et aux moteurs de recherche)
          </label>
          <Input
            id={altFieldId}
            value={state.imageAlt}
            autoComplete="off"
            onChange={(e) => editor?.chain().updateAttributes("image", { alt: e.target.value }).run()}
            className="pointer-coarse:h-10"
          />
        </div>
      )}
    </div>
  );
}
