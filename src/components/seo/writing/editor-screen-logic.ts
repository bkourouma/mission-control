/**
 * Logique pure de l'écran d'un document : enregistrement, état affiché, surlignages, état du brief, fin d'une génération.
 * Aucun accès au navigateur ni à l'API : tout est testé dans `editor-screen-logic.test.ts`.
 */
import {
  htmlToText,
  type ContentBrief,
  type ContentScores,
  type UpdateDocumentRequest,
  type WritingDocStatus,
  type WritingDocumentDto,
} from "@/lib/seo/writing/types";
import { errorStatus } from "./service-error";
import { topicColorFor } from "./topic-colors";
import type { HighlightInput } from "./editor-logic";

/* -------------------------------------------------------------------------- */
/* Accès à la page                                                             */
/* -------------------------------------------------------------------------- */

/** Les identifiants des documents de démonstration commencent par ce préfixe. */
export const DEMO_DOCUMENT_PREFIX = "demo-";

export function isDemoDocumentId(documentId: string): boolean {
  return documentId.startsWith(DEMO_DOCUMENT_PREFIX);
}

/**
 * Faut-il afficher le document ? Un document appartient au site ou n'existe pas pour lui (404).
 * Seule exception : un identifiant de démonstration (`demo-…`) tant que les données de démonstration sont actives,
 * puisqu'il n'existe pas en base. Une fois la démonstration retirée, ces identifiants redeviennent des 404.
 */
export function documentAccess(input: { documentId: string; belongsToSite: boolean; demoActive: boolean }): "allow" | "not_found" {
  if (input.belongsToSite) return "allow";
  return input.demoActive && isDemoDocumentId(input.documentId) ? "allow" : "not_found";
}

/* -------------------------------------------------------------------------- */
/* Enregistrement                                                              */
/* -------------------------------------------------------------------------- */

/** Enregistrement automatique : 30 s après la dernière modification. */
export const AUTOSAVE_DELAY_MS = 30_000;
/** Délai avant le recalcul des notes après une frappe. */
export const SCORES_DEBOUNCE_MS = 250;

/** Partie du document que l'écran peut modifier. */
export interface DocumentSnapshot {
  title: string;
  content: string;
  status: WritingDocStatus;
  brief: ContentBrief;
}

export function snapshotOf(document: Pick<WritingDocumentDto, "title" | "content" | "status" | "brief">): DocumentSnapshot {
  return { title: document.title, content: document.content, status: document.status, brief: document.brief };
}

function sameBrief(a: ContentBrief, b: ContentBrief): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Champs qui ont changé depuis le dernier enregistrement, ou `null` s'il n'y a rien à envoyer. */
export function changedFields(saved: DocumentSnapshot, current: DocumentSnapshot): UpdateDocumentRequest | null {
  const changes: UpdateDocumentRequest = {};
  if (saved.title !== current.title) changes.title = current.title;
  if (saved.content !== current.content) changes.content = current.content;
  // Le statut « génération en cours » est posé par le serveur : l'écran ne l'envoie jamais.
  if (saved.status !== current.status && current.status !== "GENERATING") changes.status = current.status;
  if (!sameBrief(saved.brief, current.brief)) changes.brief = current.brief;
  return Object.keys(changes).length > 0 ? changes : null;
}

export function isDirty(saved: DocumentSnapshot, current: DocumentSnapshot): boolean {
  return changedFields(saved, current) !== null;
}

/** Avertir avant de quitter la page : des modifications ne sont pas (encore) enregistrées. */
export function shouldWarnBeforeUnload(state: { dirty: boolean; saving: boolean }): boolean {
  return state.dirty || state.saving;
}

export interface SaveIndicator {
  dirty: boolean;
  saving: boolean;
  /** Le dernier enregistrement a échoué. */
  failed: boolean;
  /** Instant du dernier enregistrement réussi (millisecondes), ou nul. */
  savedAt: number | null;
}

export type SaveTone = "saving" | "failed" | "dirty" | "saved" | "idle";

export function saveTone(state: SaveIndicator): SaveTone {
  if (state.saving) return "saving";
  if (state.failed) return "failed";
  if (state.dirty) return "dirty";
  return state.savedAt !== null ? "saved" : "idle";
}

/** Heure locale « 14:32 ». */
export function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Texte d'état de l'enregistrement. */
export function saveStatusText(state: SaveIndicator): string {
  switch (saveTone(state)) {
    case "saving":
      return "Enregistrement en cours…";
    case "failed":
      return "Échec de l'enregistrement : modifications non enregistrées";
    case "dirty":
      return "Modifications non enregistrées";
    case "saved":
      return `Enregistré à ${formatClock(state.savedAt as number)}`;
    default:
      return "Aucune modification";
  }
}

/* -------------------------------------------------------------------------- */
/* En-tête                                                                     */
/* -------------------------------------------------------------------------- */

export const UNTITLED_DOCUMENT = "Document sans titre";

export function documentHeading(title: string): string {
  return title.trim() || UNTITLED_DOCUMENT;
}

/** Statuts que l'on peut choisir. « Génération en cours » n'est jamais un choix : il n'apparaît que s'il est déjà celui du document. */
export const SELECTABLE_STATUSES: readonly WritingDocStatus[] = ["DRAFT", "IN_REVIEW", "VALIDATED"];

export function statusChoices(current: WritingDocStatus): WritingDocStatus[] {
  return current === "GENERATING" ? ["GENERATING", ...SELECTABLE_STATUSES] : [...SELECTABLE_STATUSES];
}

const COUNT_FORMAT = new Intl.NumberFormat("fr-FR");

/** « 0 mot », « 1 mot », « 1 234 mots » (le zéro est un vrai zéro : le texte est vide). */
export function wordCountLabel(count: number): string {
  const safe = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return `${COUNT_FORMAT.format(safe)} ${safe > 1 ? "mots" : "mot"}`;
}

/** Message d'un échec de chargement du document. */
export function loadErrorMessage(error: unknown): string {
  if (errorStatus(error) === 404) return "Ce document est introuvable. Il a peut-être été supprimé.";
  if (error instanceof Error && error.message.trim() && !/^Erreur \d{3}$/.test(error.message.trim())) return error.message.trim();
  return "Impossible de charger le document. Réessayez dans un instant.";
}

/* -------------------------------------------------------------------------- */
/* Notes, brief, génération                                                    */
/* -------------------------------------------------------------------------- */

/** Phrases à surligner dans l'éditeur : celles qui se rattachent à un sujet, avec la couleur du sujet. */
export function selectHighlights(scores: ContentScores | null, brief: ContentBrief): HighlightInput[] {
  if (!scores) return [];
  const result: HighlightInput[] = [];
  for (const sentence of scores.topics.sentences) {
    if (sentence.topicId === null) continue;
    result.push({
      start: sentence.start,
      end: sentence.end,
      text: sentence.text,
      color: topicColorFor(brief.topics, sentence.topicId).highlight,
    });
  }
  return result;
}

/** Le brief a de quoi guider la rédaction : au moins un sujet ou un plan. */
export function isBriefReady(brief: ContentBrief): boolean {
  return brief.topics.length > 0 || brief.outline.length > 0;
}

export type GenerationOutcome = "done" | "stopped" | "error";

export interface GenerationResult {
  /** Contenu à garder dans l'éditeur. */
  content: string;
  /** Faut-il l'enregistrer (document + version « génération ») ? */
  persist: boolean;
}

/**
 * Fin d'une génération. Si rien n'a été produit (erreur ou arrêt avant le premier mot), le texte d'avant est rétabli et
 * rien n'est enregistré : on ne remplace jamais un article par un texte vide. Sinon le texte produit est gardé et
 * enregistré, même s'il est incomplet (arrêt ou erreur en cours de route).
 */
export function resolveGeneration(html: string, previousContent: string): GenerationResult {
  const produced = htmlToText(html).length > 0;
  if (!produced) return { content: previousContent, persist: false };
  return { content: html, persist: true };
}

/** Libellé de la version créée par une génération. */
export function generationVersionLabel(outcome: GenerationOutcome): string {
  return outcome === "done" ? "Génération de l'article" : "Génération de l'article (incomplète)";
}
