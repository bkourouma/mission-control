"use client";

import { X } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MAX_TAGS, addTags, removeTag, removedTagAnnouncement, tagAnnouncement } from "./lists-logic";

/**
 * Saisie d'étiquettes par puces : Entrée ou virgule ajoute, la croix retire, Retour arrière retire la dernière
 * quand le champ est vide. Chaque ajout ou retrait est annoncé dans une zone `aria-live`.
 */
export function TagEditor({
  tags,
  onChange,
  label,
  max = MAX_TAGS,
  error,
  disabled = false,
  className,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
  label: string;
  max?: number;
  /** Message d'erreur affiché sous le champ (et relié à lui). */
  error?: string | null;
  disabled?: boolean;
  className?: string;
}) {
  const uid = useId();
  const [draft, setDraft] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const inputId = `${uid}-input`;
  const hintId = `${uid}-hint`;
  const errorId = `${uid}-error`;
  const shownError = error ?? localError;

  function commit(text: string) {
    if (!text.trim()) return;
    const result = addTags(tags, text, max);
    if (result.added.length > 0) onChange(result.tags);
    setLocalError(result.error);
    setAnnouncement(tagAnnouncement(result));
    // Une saisie refusée pour cause de limite reste dans le champ pour être corrigée ; sinon le champ est vidé.
    if (!result.error || result.added.length > 0) setDraft("");
  }

  function remove(tag: string) {
    onChange(removeTag(tags, tag));
    setLocalError(null);
    setAnnouncement(removedTagAnnouncement(tag));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && draft.trim() === "") return; // champ vide : Entrée envoie le formulaire parent
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit(draft);
    } else if (event.key === "Backspace" && draft === "" && tags.length > 0) {
      event.preventDefault();
      remove(tags[tags.length - 1]!);
    }
  }

  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label htmlFor={inputId} className="text-sm font-medium">
        {label}
      </label>
      {tags.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {tags.map((tag) => (
          <Badge key={tag} variant="secondary" className="h-auto max-w-full min-w-0 gap-1 py-0.5 whitespace-normal">
            <span className="min-w-0 break-all">{tag}</span>
            <button
              type="button"
              aria-label={`Retirer l’étiquette ${tag}`}
              disabled={disabled}
              onClick={() => remove(tag)}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:-my-2 pointer-coarse:size-11"
            >
              <X className="size-3" aria-hidden />
            </button>
          </Badge>
        ))}
        </div>
      )}
        <Input
          id={inputId}
          type="text"
          value={draft}
          disabled={disabled}
          autoComplete="off"
          enterKeyHint="enter"
          placeholder={tags.length === 0 ? "Ex. : priorité" : "Ajouter une étiquette"}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? `${hintId} ${errorId}` : hintId}
          onChange={(e) => {
            const value = e.target.value;
            // Une virgule collée ou tapée sur mobile valide les étiquettes déjà saisies.
            if (value.includes(",")) commit(value);
            else {
              setDraft(value);
              if (localError) setLocalError(null);
            }
          }}
          onKeyDown={onKeyDown}
          onBlur={() => commit(draft)}
        />
      <p id={hintId} className="text-xs text-muted-foreground">
        Entrée ou virgule pour ajouter · {tags.length} / {max}
      </p>
      {shownError && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {shownError}
        </p>
      )}
      <p aria-live="polite" role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
