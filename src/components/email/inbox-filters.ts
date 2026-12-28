/** Petite logique pure de la boîte globale (filtres et sélection), sans React : testable seule. */
import { PRIORITY_LABEL } from "@/components/email/priority-badge";
import type { Priority } from "@/lib/email/types";
import type { EmailStatusFilter } from "@/lib/types";

/** Nombre de filtres rangés derrière le bouton « Filtres » du téléphone (le tri n'en est pas un). */
export function countActiveFilters(status: EmailStatusFilter, priorities: readonly Priority[]): number {
  return (status === "all" ? 0 : 1) + (priorities.length ? 1 : 0);
}

export function priorityButtonLabel(priorities: readonly Priority[]): string {
  if (!priorities.length) return "Priorité : toutes";
  if (priorities.length === 1) return `Priorité : ${PRIORITY_LABEL[priorities[0]].toLowerCase()}`;
  return `Priorité : ${priorities.length} choisies`;
}

/** Message à ouvrir en se déplaçant avec j (delta = 1) ou k (delta = -1). `null` si la liste est vide. */
export function movedSelection(ids: readonly string[], current: string | null, delta: 1 | -1): string | null {
  if (!ids.length) return null;
  const idx = current ? ids.indexOf(current) : -1;
  const next = idx < 0 ? (delta > 0 ? 0 : ids.length - 1) : idx + delta;
  return ids[Math.min(ids.length - 1, Math.max(0, next))];
}

/** Message à ouvrir quand on archive `archived` : le suivant, sinon le précédent. */
export function selectionAfterArchive(ids: readonly string[], archived: string): string | null {
  const idx = ids.indexOf(archived);
  if (idx < 0) return null;
  return ids[idx + 1] ?? ids[idx - 1] ?? null;
}

/** Vrai si un raccourci clavier doit être ignoré (saisie en cours, réponse en préparation, dialogue ou menu). */
export const SHORTCUT_IGNORE = "input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog], [role=menu], [data-reply-composer]";

/** Dialogue ouvert (hors animation de fermeture). */
export const OPEN_DIALOG = "[role=dialog]:not([data-closed]), [role=alertdialog]:not([data-closed])";

/** Réponse en cours d'écriture avec du texte : changer de message la perdrait. */
export const DRAFT_OPEN = "[data-reply-draft]";

/**
 * Raccourcis globaux : muets pendant une saisie, tant qu'un dialogue est ouvert et tant qu'une réponse non vide
 * est en cours, même si le focus a quitté le dialogue ou le formulaire.
 */
export function shortcutBlocked(target: { closest: (selector: string) => unknown }, doc: { querySelector: (selector: string) => unknown }): boolean {
  return !!target.closest(SHORTCUT_IGNORE) || !!doc.querySelector(OPEN_DIALOG) || !!doc.querySelector(DRAFT_OPEN);
}

/**
 * Ctrl (ou Cmd) + Entrée n'envoie que si la frappe vient d'un champ de saisie du formulaire (jamais d'un bouton,
 * ni d'un portail React dont les événements remontent jusqu'à lui) et qu'aucune question n'est affichée.
 */
export function isSendShortcut(key: { ctrlKey: boolean; metaKey: boolean; key: string }, targetInField: boolean, dialogOpen: boolean): boolean {
  return targetInField && !dialogOpen && (key.ctrlKey || key.metaKey) && key.key === "Enter";
}

/** Page suivante automatique : jamais après un échec, sinon la sentinelle en bas de liste relance sans fin. */
export function canLoadMore(hasNextPage: boolean, isFetchingNextPage: boolean, failed: boolean): boolean {
  return hasNextPage && !isFetchingNextPage && !failed;
}

/** Échec retenu d'une demande : `key` identifie la requête, `pages` le nombre de pages déjà reçues. */
export type FailureMemory = { key: string; pages: number; message: string } | null;

/**
 * L'actualisation périodique efface l'erreur de react-query : on la retient tant que la même demande n'a pas abouti
 * (même clé, pas de page de plus). Renvoie `memory` tel quel si rien ne change.
 */
export function rememberFailure(memory: FailureMemory, key: string, pages: number, error: string | null): FailureMemory {
  const kept = memory && memory.key === key && memory.pages === pages ? memory : null;
  if (error === null || kept?.message === error) return kept;
  return { key, pages, message: error };
}
