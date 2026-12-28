import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/** Libellé unique de la mention de portée restreinte (partagé par la vue d'ensemble, Search Console et Trafic). */
export const SCOPE_NOTE_TEXT = "Chiffres hors requêtes anonymisées par Google (portée restreinte à un sous-dossier ou à une page).";

/** Texte à afficher, ou null quand la portée n'est pas restreinte. PUR (testé). */
export function scopeNoteText(scopeRestricted: boolean | undefined | null): string | null {
  return scopeRestricted ? SCOPE_NOTE_TEXT : null;
}

/** Mention discrète, toujours visible (jamais dans une infobulle seule, pour le mobile). N'affiche rien si la portée n'est pas restreinte. */
export function ScopeNote({ scopeRestricted, className }: { scopeRestricted: boolean | undefined | null; className?: string }) {
  const text = scopeNoteText(scopeRestricted);
  if (!text) return null;
  return (
    <p className={cn("type-caption flex items-start gap-1.5 text-muted-foreground", className)}>
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 text-pretty">{text}</span>
    </p>
  );
}
