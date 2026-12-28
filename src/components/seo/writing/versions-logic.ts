/**
 * Historique des versions d'un document (logique pure, sans React ni réseau).
 */
import { WRITING_VERSION_KIND_LABELS, type WritingVersionKind, type WritingVersionSummary } from "@/lib/seo/writing/types";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";
import { errorStatus } from "./service-error";

/** Nombre maximal de versions conservées par document. */
export const MAX_VERSIONS = 50;

/** Mention affichée sur la plus ancienne version de la liste. */
export const ORIGINAL_VERSION_NOTE = "Version d'origine conservée";

/** Longueur maximale (en caractères) de l'aperçu en texte brut. */
export const PREVIEW_MAX_CHARS = 1500;

/** Texte de confirmation de la restauration. */
export const RESTORE_CONFIRMATION = "Votre texte actuel sera conservé dans une nouvelle version avant la restauration.";

const nf = new Intl.NumberFormat("fr-FR");

/** Phrase sur la limite de versions, à afficher sous la liste. */
export function maxVersionsNote(): string {
  return `Jusqu'à ${nf.format(MAX_VERSIONS)} versions sont conservées pour chaque document.`;
}

/** Libellé d'un type de version ; un type inconnu retombe sur « Version ». */
export function versionKindLabel(kind: WritingVersionKind): string {
  return WRITING_VERSION_KIND_LABELS[kind] ?? "Version";
}

/** Date au format « 22 octobre 2026, 14 h 32 » (fr-FR). « — » si la date est illisible. `timeZone` sert aux tests. */
export function formatVersionDate(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const day = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone }).format(date);
  const parts = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).formatToParts(date);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "0";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${day}, ${Number(hour)} h ${minute}`;
}

/** Durée écoulée : « à l'instant », « il y a 3 min », « il y a 2 h », « il y a 5 j », « il y a 3 mois », « il y a 2 ans ». */
export function relativeTimeLabel(iso: string, now: Date | number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const current = typeof now === "number" ? now : now.getTime();
  const seconds = Math.floor((current - then) / 1000);
  if (seconds < 60) return "à l'instant";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `il y a ${days} j`;
  if (days < 365) return `il y a ${Math.min(11, Math.floor(days / 30))} mois`;
  const years = Math.floor(days / 365);
  return `il y a ${years} ${years > 1 ? "ans" : "an"}`;
}

/** Copie triée du plus récent au plus ancien (à date égale : ordre inverse de réception). Ne modifie pas la liste reçue. */
export function sortVersionsNewestFirst(versions: readonly WritingVersionSummary[]): WritingVersionSummary[] {
  return versions
    .map((version, position) => ({ version, position, time: new Date(version.createdAt).getTime() }))
    .sort((a, b) => {
      const ta = Number.isNaN(a.time) ? Number.NEGATIVE_INFINITY : a.time;
      const tb = Number.isNaN(b.time) ? Number.NEGATIVE_INFINITY : b.time;
      return tb === ta ? b.position - a.position : tb - ta;
    })
    .map((entry) => entry.version);
}

/** Identifiant de la version d'origine : la plus ancienne ; nul si la liste est vide. */
export function originalVersionId(versions: readonly WritingVersionSummary[]): string | null {
  const sorted = sortVersionsNewestFirst(versions);
  return sorted.length ? sorted[sorted.length - 1].id : null;
}

/** Titre d'une ligne : le libellé s'il existe, sinon le type de version. */
export function versionTitle(version: Pick<WritingVersionSummary, "label" | "kind">): string {
  const label = version.label?.trim();
  return label ? label : versionKindLabel(version.kind);
}

/** « 1 240 mots » ; « 1 mot » au singulier. */
export function wordCountLabel(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  return `${nf.format(n)} ${n > 1 ? "mots" : "mot"}`;
}

/** Aperçu en texte brut, tronqué à `max` caractères (coupe sur un espace quand c'est possible, ajoute « … »). */
export function truncatePreview(text: string, max = PREVIEW_MAX_CHARS): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const slice = text.slice(0, max);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > max * 0.6 ? slice.slice(0, lastSpace) : slice;
  return { text: `${cut.trimEnd()}…`, truncated: true };
}

/* -------------------------------------------------------------------------- */
/* Chargement de la liste : état et réducteur purs                             */
/* -------------------------------------------------------------------------- */

export type VersionsListState =
  | { phase: "loading" }
  | { phase: "ready"; versions: WritingVersionSummary[] }
  | { phase: "error"; message: string };

export type VersionsListEvent =
  | { type: "start" }
  | { type: "loaded"; versions: WritingVersionSummary[] }
  | { type: "failed"; message: string };

/** Pendant un rechargement, la liste déjà affichée reste visible (pas de clignotement). */
export function versionsListReducer(state: VersionsListState, event: VersionsListEvent): VersionsListState {
  switch (event.type) {
    case "start":
      return state.phase === "ready" ? state : { phase: "loading" };
    case "loaded":
      return { phase: "ready", versions: sortVersionsNewestFirst(event.versions) };
    case "failed":
      return { phase: "error", message: event.message };
  }
}

/** Message d'erreur affichable : celui du serveur s'il est lisible, sinon le texte de repli. */
export function versionsErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const message = error.message.trim();
  if (!message || message.length > 400 || /^Erreur( \d+)?$/.test(message)) return fallback;
  return readableMessage("redaction", errorStatus(error), message);
}
