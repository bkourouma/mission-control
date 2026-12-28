/**
 * Logique pure de l'écran d'un document : enregistrement, état affiché, surlignages, état du brief, fin d'une génération.
 * Aucun accès au navigateur ni à l'API : tout est testé dans `editor-screen-logic.test.ts`.
 */
import type { ScoringDetails } from "@/lib/seo/writing/scoring";
import {
  htmlToText,
  type ContentBrief,
  type ContentScores,
  type SiteWritingProfile,
  type UpdateDocumentRequest,
  type WritingDocStatus,
  type WritingDocumentDto,
} from "@/lib/seo/writing/types";
import type { ComputeAnalysis, ComputeScores, ScoreInput } from "./api-types";
import type { HighlightSource } from "./editor-logic";
import { publicationFieldsOf, publicationPatch, samePublication, type PublicationFields } from "./publication-logic";
import { errorStatus } from "./service-error";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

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
  /** Champs de publication (titre SEO, méta-description, slug, auteur, sources) ; vides pour un document antérieur. */
  publication: PublicationFields;
}

export function snapshotOf(document: WritingDocumentDto): DocumentSnapshot {
  return { title: document.title, content: document.content, status: document.status, brief: document.brief, publication: publicationFieldsOf(document) };
}

function sameBrief(a: ContentBrief, b: ContentBrief): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Champs de publication à envoyer : seulement ceux dont la valeur à envoyer a changé. Un slug invalide n'est pas envoyé
 * (voir `publicationPatch`) : tant qu'il l'est, il ne compte pas comme une modification à enregistrer.
 */
function changedPublicationPatch(saved: PublicationFields, current: PublicationFields): Partial<ReturnType<typeof publicationPatch>> {
  const before = publicationPatch(saved);
  const after = publicationPatch(current);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(after) as (keyof typeof after)[]) {
    if (after[key] !== undefined && JSON.stringify(before[key]) !== JSON.stringify(after[key])) out[key] = after[key];
  }
  return out;
}

/** Champs qui ont changé depuis le dernier enregistrement, ou `null` s'il n'y a rien à envoyer. */
export function changedFields(saved: DocumentSnapshot, current: DocumentSnapshot): UpdateDocumentRequest | null {
  const changes: UpdateDocumentRequest = {};
  if (saved.title !== current.title) changes.title = current.title;
  if (saved.content !== current.content) changes.content = current.content;
  // Le statut « génération en cours » est posé par le serveur : l'écran ne l'envoie jamais.
  if (saved.status !== current.status && current.status !== "GENERATING") changes.status = current.status;
  if (!sameBrief(saved.brief, current.brief)) changes.brief = current.brief;
  if (!samePublication(saved.publication, current.publication)) Object.assign(changes, changedPublicationPatch(saved.publication, current.publication));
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
  if (error instanceof Error && error.message.trim() && !/^Erreur \d{3}$/.test(error.message.trim())) return readableMessage("redaction", errorStatus(error), error.message.trim());
  return "Impossible de charger le document. Réessayez dans un instant.";
}

/* -------------------------------------------------------------------------- */
/* Notes, brief, génération                                                    */
/* -------------------------------------------------------------------------- */

/** Notes affichées par l'éditeur, avec le détail du calcul quand il existe (sans détail : pas de surlignage). */
export interface LiveResult {
  scores: ContentScores;
  details: ScoringDetails | null;
}

/**
 * Fonction de calcul des notes de l'éditeur. Par défaut le calcul complet (`defaultAnalysis`) ; une fonction de notes
 * seule, injectée par un test ou un autre écran, donne des notes sans détail, donc sans surlignage.
 */
export function resolveCompute(
  defaultAnalysis: ComputeAnalysis,
  computeScores?: ComputeScores,
  computeAnalysis?: ComputeAnalysis,
): (input: ScoreInput) => LiveResult {
  if (computeAnalysis) return (input) => computeAnalysis(input);
  if (computeScores) return (input) => ({ scores: computeScores(input), details: null });
  return (input) => defaultAnalysis(input);
}

/** Garde le résultat précédent s'il est identique (mêmes objets) : évite de recalculer le surlignage pour rien. */
export function sameLiveResult(previous: LiveResult | null, next: LiveResult): LiveResult {
  return previous && previous.scores === next.scores && previous.details === next.details ? previous : next;
}

/**
 * Ce que l'éditeur tire du détail des notes pour surligner les phrases : plages, texte des blocs analysés, ordre des
 * sujets (la couleur d'un sujet est celle de son rang, comme dans la légende du panneau des notes).
 */
export function highlightSourceOf(details: Pick<ScoringDetails, "highlights" | "blocks" | "topicIds"> | null): HighlightSource | null {
  if (!details) return null;
  return { ranges: details.highlights, blockTexts: details.blocks.map((b) => b.text), topicIds: details.topicIds };
}

/** Le brief a de quoi guider la rédaction : au moins un sujet ou un plan. */
export function isBriefReady(brief: ContentBrief): boolean {
  return brief.topics.length > 0 || brief.outline.length > 0;
}

/**
 * Texte à afficher à la fin d'une génération. Si rien n'a été produit (erreur ou arrêt avant le premier mot), le texte
 * d'avant est rétabli : on ne remplace jamais un article par un texte vide. Sinon le texte produit est gardé, même
 * incomplet (arrêt ou erreur en cours de route). L'enregistrement est fait par le serveur.
 */
export function resolveGeneration(html: string, previousContent: string): string {
  return htmlToText(html).length > 0 ? html : previousContent;
}

/* -------------------------------------------------------------------------- */
/* Publication                                                                 */
/* -------------------------------------------------------------------------- */

/** Données structurées (JSON-LD) du dernier enregistrement et constats du validateur. */
export interface StructuredState {
  data: string | null;
  findings: { severity: "error" | "warning"; message: string }[];
}

/** Données structurées d'un document renvoyé par le serveur ; absentes (document antérieur, démonstration) : aucune. */
export function structuredOf(document: Pick<WritingDocumentDto, "structuredData" | "structuredDataFindings">): StructuredState {
  return { data: document.structuredData ?? null, findings: document.structuredDataFindings ?? [] };
}

/** Auteur par défaut de la fiche du site ; `null` si ni le nom ni la biographie ne sont renseignés. */
export function profileAuthorOf(profile: Pick<SiteWritingProfile, "authorName" | "authorBio"> | null | undefined): { name: string; bio: string } | null {
  const name = profile?.authorName?.trim() ?? "";
  const bio = profile?.authorBio?.trim() ?? "";
  return name || bio ? { name, bio } : null;
}
