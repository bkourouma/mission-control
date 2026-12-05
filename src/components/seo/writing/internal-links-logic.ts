/**
 * Logique pure du panneau « Liens internes » : requête, insertion d'un lien dans le texte courant, état affiché.
 * Aucun accès au navigateur ni à l'API : tout est testé dans `internal-links-logic.test.ts`.
 */
import { insertLinkInHtml, type IncomingLinkSuggestion, type OutgoingLinkSuggestion } from "@/lib/seo/writing/internal-links";
import type { InternalLinksRequest, InternalLinksResponse } from "./api-types";

export const NO_AUDIT_MESSAGE = "Ce site n'a pas encore d'audit terminé : lancez un audit pour connaître ses pages et recevoir des propositions de liens.";
export const PASSAGE_CHANGED_MESSAGE = "Le passage a changé : actualisez les propositions.";
export const INCOMING_NOTE =
  "Ces liens sont à ajouter dans les pages concernées : ils ne sont pas modifiés automatiquement. L'adresse finale de l'article n'est connue qu'une fois celui-ci publié.";

/** Texte courant de l'éditeur envoyé au serveur (le titre est omis s'il est vide : le serveur reprend alors celui du document). */
export function buildInternalLinksRequest(html: string, title: string): InternalLinksRequest {
  const request: InternalLinksRequest = { html };
  if (title.trim()) request.title = title;
  return request;
}

/** Une suggestion sortante se reconnaît à sa page et à son ancre (une page n'a qu'une suggestion par réponse). */
export function suggestionKey(suggestion: Pick<OutgoingLinkSuggestion, "url" | "anchor">): string {
  return `${suggestion.url}\u0000${suggestion.anchor}`;
}

export type InsertResult = { ok: true; html: string } | { ok: false; message: string };

/** Insère le lien dans le HTML courant ; le passage a pu changer depuis la proposition : message clair, texte intact. */
export function insertSuggestion(html: string, suggestion: OutgoingLinkSuggestion): InsertResult {
  const next = insertLinkInHtml(html, suggestion);
  if (next === null || next === html) return { ok: false, message: PASSAGE_CHANGED_MESSAGE };
  return { ok: true, html: next };
}

export type LinksState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; error: unknown }
  | { phase: "done"; result: InternalLinksResponse };

/** Adresses connues à transmettre au contrôle SEO : seulement avec une réponse « ok » d'un audit qui a des pages. */
export function knownUrlsOf(state: LinksState): readonly string[] | undefined {
  if (state.phase !== "done" || state.result.status !== "ok") return undefined;
  return state.result.knownUrls;
}

/** Vrai quand l'index des pages connues est tronqué (2 000 pages max) : les liens vers une page absente ne sont pas « inconnus ». */
export function knownUrlsTruncatedOf(state: LinksState): boolean {
  return state.phase === "done" && state.result.status === "ok" && state.result.truncated === true;
}

/** Libellé du bouton d'analyse. */
export function analyzeLabel(state: LinksState): string {
  return state.phase === "done" ? "Actualiser" : "Analyser les liens";
}

const DATE_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const COUNT_FORMAT = new Intl.NumberFormat("fr-FR");

/** « Dernier audit utilisé : 12 novembre 2026 · 248 pages » ; sans date lisible, le nombre de pages seul. */
export function auditSummary(result: Pick<InternalLinksResponse, "auditFinishedAt" | "pageCount" | "truncated">): string {
  const pages = `${COUNT_FORMAT.format(result.pageCount)} ${result.pageCount > 1 ? "pages" : "page"}`;
  const time = result.auditFinishedAt ? Date.parse(result.auditFinishedAt) : Number.NaN;
  const parts: string[] = [];
  if (Number.isFinite(time)) parts.push(`Dernier audit utilisé : ${DATE_FORMAT.format(new Date(time))}`);
  parts.push(pages + (result.truncated ? " (liste tronquée)" : ""));
  return parts.join(" · ");
}

export interface PassageParts {
  before: string;
  anchor: string;
  after: string;
}

/** Découpe le passage autour de l'ancre pour la mettre en évidence ; sans ancre retrouvée, tout le passage est « avant ». */
export function splitPassage(suggestion: Pick<OutgoingLinkSuggestion, "passage" | "anchor" | "anchorOffset">): PassageParts {
  const { passage, anchor } = suggestion;
  const at = passage.startsWith(anchor, suggestion.anchorOffset) ? suggestion.anchorOffset : passage.indexOf(anchor);
  if (anchor === "" || at < 0) return { before: passage, anchor: "", after: "" };
  return { before: passage.slice(0, at), anchor, after: passage.slice(at + anchor.length) };
}

/** Pertinence arrondie, 0 à 100. */
export function scoreLabel(score: number): string {
  const safe = Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 0;
  return `Pertinence ${safe} sur 100`;
}

/** Adresse lisible : sans protocole ni barre finale. */
export function displayUrl(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/$/, "");
}

/** Pages entrantes : l'ancre à copier (la première variante). */
export function incomingAnchors(suggestion: Pick<IncomingLinkSuggestion, "anchor" | "anchorAlternatives">): string[] {
  const all = [suggestion.anchor, ...(suggestion.anchorAlternatives ?? [])].filter((a) => a.trim() !== "");
  return [...new Set(all)];
}

export function hasNoSuggestions(result: InternalLinksResponse): boolean {
  return result.status === "ok" && result.outgoing.length === 0 && result.incoming.length === 0;
}
