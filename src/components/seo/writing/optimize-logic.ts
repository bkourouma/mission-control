/**
 * Logique pure de l'écran « Optimiser une page » : validation du formulaire, avertissement de domaine,
 * regroupement des corrections, texte copiable, état de l'analyse et données des notes.
 */
import type { PageOptimizationResult, ScoreInput } from "./api-types";
import {
  PAGE_SUGGESTION_KINDS,
  PAGE_SUGGESTION_KIND_LABELS,
  MAX_KEYWORD_LENGTH,
  emptyBrief,
  isHttpUrl,
  pageOptimizationRequestSchema,
  type PageOptimizationRequest,
  type PageSuggestion,
  type PageSuggestionKind,
  type WritingDocumentDto,
} from "@/lib/seo/writing/types";

export interface OptimizeFormErrors {
  url?: string;
  keyword?: string;
}

export type OptimizeFormResult = { ok: true; request: PageOptimizationRequest } | { ok: false; errors: OptimizeFormErrors };

/** Adresse collée : espaces, retours à la ligne et espaces insécables de bord retirés. */
export function cleanUrl(raw: string): string {
  return (raw ?? "").replace(/^[\s ​]+|[\s ​]+$/g, "");
}

/** Valide le formulaire avec le schéma partagé ; messages en français. Le mot-clé vide est simplement omis. */
export function validateOptimizeForm(input: { url: string; keyword: string }): OptimizeFormResult {
  const keyword = input.keyword.trim();
  const parsed = pageOptimizationRequestSchema.safeParse({ url: cleanUrl(input.url), ...(keyword ? { keyword } : {}) });
  if (parsed.success) return { ok: true, request: parsed.data };
  const errors: OptimizeFormErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (field === "url" && !errors.url) errors.url = issue.message;
    if (field === "keyword" && !errors.keyword) errors.keyword = issue.message;
  }
  if (!errors.url && !errors.keyword) errors.url = "Vérifiez l'adresse de la page.";
  return { ok: false, errors };
}

/** Longueur maximale d'une adresse reçue dans le lien « Optimiser cette page ». */
export const PREFILL_URL_MAX = 2048;

/**
 * Valeurs initiales du formulaire depuis l'adresse de la page (`?url=…&motcle=…`, liens « Optimiser cette page ») :
 * adresse http(s) seulement et bornée, mot-clé borné ; toute valeur absente, répétée ou invalide donne une chaîne vide.
 * Rien n'est lancé : les champs sont seulement préremplis.
 */
export function optimizePrefill(search: Record<string, string | string[] | undefined> | null | undefined): { url: string; keyword: string } {
  const one = (v: string | string[] | undefined): string => (typeof v === "string" ? v : "");
  const rawUrl = cleanUrl(one(search?.url));
  const url = rawUrl.length <= PREFILL_URL_MAX && isHttpUrl(rawUrl) ? rawUrl : "";
  const rawKeyword = one(search?.motcle).replace(/\s+/g, " ").trim();
  const keyword = rawKeyword.length <= MAX_KEYWORD_LENGTH ? rawKeyword : "";
  return { url, keyword };
}

function normalizeHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
}

/** Nom de domaine d'une adresse (sans « www ») ; nul si elle est illisible. */
export function hostOf(url: string): string | null {
  try {
    const host = new URL(cleanUrl(url)).hostname;
    return host ? normalizeHost(host) : null;
  } catch {
    return null;
  }
}

/** Phrase rappelant le domaine attendu (la vérification faisant foi est faite par le serveur). */
export function expectedDomainNote(siteDomain: string): string {
  const domain = normalizeHost(siteDomain);
  return domain
    ? `La page doit appartenir à votre site (${domain}). Le serveur vérifie l'adresse avant de la lire.`
    : "La page doit appartenir à votre site. Le serveur vérifie l'adresse avant de la lire.";
}

/**
 * Avertissement (jamais un refus) quand le domaine saisi est visiblement différent de celui du site.
 * Un sous-domaine du site et la variante « www » sont acceptés. Nul si tout semble correct ou si l'adresse est illisible.
 */
export function domainWarning(url: string, siteDomain: string): string | null {
  const expected = normalizeHost(siteDomain);
  const host = hostOf(url);
  if (!expected || !host) return null;
  if (host === expected || host.endsWith(`.${expected}`)) return null;
  return `Cette adresse semble appartenir à ${host}, pas à ${expected}. Seules les pages de votre site peuvent être analysées : la demande risque d'être refusée.`;
}

export interface SuggestionGroup {
  kind: PageSuggestionKind;
  label: string;
  count: number;
  items: PageSuggestion[];
}

/** Regroupe les corrections par type (ordre du contrat), en ignorant les types sans correction. */
export function groupSuggestions(suggestions: readonly PageSuggestion[]): SuggestionGroup[] {
  const groups: SuggestionGroup[] = [];
  for (const kind of PAGE_SUGGESTION_KINDS) {
    const items = suggestions.filter((s) => s.kind === kind);
    if (items.length > 0) groups.push({ kind, label: PAGE_SUGGESTION_KIND_LABELS[kind], count: items.length, items });
  }
  return groups;
}

/** « 1 correction » / « 3 corrections ». */
export function correctionsCountLabel(count: number): string {
  return `${count} ${count > 1 ? "corrections" : "correction"}`;
}

/** Texte copié pour une correction : la proposition seule, prête à coller dans la page. */
export function suggestionCopyText(suggestion: PageSuggestion): string {
  return suggestion.proposal.trim();
}

/** Données des notes calculées sur le contenu de la page lue. */
export function buildScoreInput(document: WritingDocumentDto, siteDomain: string): ScoreInput {
  return {
    html: document.content,
    title: document.title,
    keyword: document.keyword,
    brief: document.brief ?? emptyBrief(document.keyword),
    siteDomain,
  };
}

/** Lien vers le document créé dans l'éditeur. */
export function editorHref(siteId: string, documentId: string): string {
  return `/seo/${encodeURIComponent(siteId)}/redaction/${encodeURIComponent(documentId)}`;
}

/** État de l'analyse. */
export type OptimizeState =
  | { phase: "idle" }
  | { phase: "running" }
  | { phase: "done"; result: PageOptimizationResult }
  | { phase: "error"; error: unknown };

export type OptimizeAction =
  | { type: "start" }
  | { type: "success"; result: PageOptimizationResult }
  | { type: "failure"; error: unknown }
  | { type: "cancel" };

export function optimizeReducer(state: OptimizeState, action: OptimizeAction): OptimizeState {
  switch (action.type) {
    case "start":
      return state.phase === "running" ? state : { phase: "running" };
    case "success":
      return state.phase === "running" ? { phase: "done", result: action.result } : state;
    case "failure":
      return state.phase === "running" ? { phase: "error", error: action.error } : state;
    case "cancel":
      return state.phase === "running" ? { phase: "idle" } : state;
  }
}
