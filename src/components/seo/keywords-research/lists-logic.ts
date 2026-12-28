/**
 * Logique pure de l'écran Listes : validation du nom et des étiquettes, filtre et tri des listes, filtre des
 * éléments, textes de résumé, colonnes de la table d'une liste, nom de fichier d'export.
 * Aucun import de React : tout est testable sans navigateur.
 */
import { ApiError } from "@/lib/api-client";
import {
  DEFAULT_EXPORT_COLUMNS,
  MAX_LIST_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  createKeywordListSchema,
  normalizeTag,
  updateKeywordListSchema,
  type KeywordListItemDto,
  type KeywordListSummary,
} from "@/lib/seo/keywords-research/types";
import { errorCode } from "./api-errors";
import { dataDateLabel } from "./keyword-format";
import type { KeywordExportRequest } from "./api-types";
import { masked, plainMessage } from "@/components/seo/ai-visibility/masked-message";

export { MAX_LIST_NAME_LENGTH, MAX_NOTE_LENGTH, MAX_TAGS, MAX_TAG_LENGTH };

// ─────────────────────────────────────────────────────────────
// Étiquettes
// ─────────────────────────────────────────────────────────────

/** Sépare une saisie en étiquettes (virgules, points-virgules ou retours à la ligne), normalisées, sans vide. */
export function splitTagInput(text: string): string[] {
  return text.split(/[,;，\n\r]+/).map(normalizeTag).filter(Boolean);
}

export interface AddTagsResult {
  tags: string[];
  /** Étiquettes réellement ajoutées. */
  added: string[];
  /** Étiquettes ignorées parce qu'elles étaient déjà présentes. */
  duplicates: string[];
  /** Message français si une limite empêche l'ajout (nombre ou longueur) ; nul sinon. */
  error: string | null;
}

/** Ajoute les étiquettes saisies : normalisées, sans doublon, `max` au plus, `MAX_TAG_LENGTH` caractères chacune. */
export function addTags(current: readonly string[], input: string, max: number = MAX_TAGS): AddTagsResult {
  const tags = [...current];
  const added: string[] = [];
  const duplicates: string[] = [];
  let error: string | null = null;
  for (const tag of splitTagInput(input)) {
    if (tag.length > MAX_TAG_LENGTH) {
      error = `Une étiquette ne doit pas dépasser ${MAX_TAG_LENGTH} caractères.`;
      continue;
    }
    if (tags.includes(tag)) {
      duplicates.push(tag);
      continue;
    }
    if (tags.length >= max) {
      error = `Au plus ${max} étiquettes.`;
      break;
    }
    tags.push(tag);
    added.push(tag);
  }
  return { tags, added, duplicates, error };
}

/** Retire une étiquette. */
export function removeTag(tags: readonly string[], tag: string): string[] {
  return tags.filter((t) => t !== tag);
}

/** Annonce vocale (zone `aria-live`) après un ajout ou un retrait. */
export function tagAnnouncement(result: Pick<AddTagsResult, "added" | "duplicates" | "error">): string {
  if (result.error) return result.error;
  if (result.added.length > 0) return result.added.length === 1 ? `Étiquette « ${result.added[0]} » ajoutée.` : `${result.added.length} étiquettes ajoutées.`;
  if (result.duplicates.length > 0) return `Étiquette « ${result.duplicates[0]} » déjà présente.`;
  return "";
}

export function removedTagAnnouncement(tag: string): string {
  return `Étiquette « ${tag} » retirée.`;
}

// ─────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────

export type ListFormValidation =
  | { ok: true; input: { name: string; tags: string[] } }
  | { ok: false; nameError: string | null; tagsError: string | null };

function issueFor(issues: readonly { path: PropertyKey[]; message: string }[], field: "name" | "tags"): string | null {
  return issues.find((i) => i.path[0] === field)?.message ?? null;
}

/** Valide un nom et des étiquettes (création ou modification de liste) avec les schémas du contrat. */
export function validateListForm(name: string, tags: readonly string[], mode: "create" | "update" = "create"): ListFormValidation {
  const schema = mode === "create" ? createKeywordListSchema : updateKeywordListSchema;
  const parsed = schema.safeParse({ name, tags: [...tags] });
  if (parsed.success) {
    const data = parsed.data;
    return { ok: true, input: { name: data.name ?? name.trim(), tags: data.tags ?? [] } };
  }
  const nameError = issueFor(parsed.error.issues, "name");
  const tagsError = issueFor(parsed.error.issues, "tags");
  return { ok: false, nameError: nameError ?? (tagsError ? null : "Le nom de la liste est invalide."), tagsError };
}

/** Note d'un mot-clé : message d'erreur si elle dépasse 500 caractères. */
export function validateNote(note: string): string | null {
  return note.length > MAX_NOTE_LENGTH ? `La note ne doit pas dépasser ${MAX_NOTE_LENGTH} caractères.` : null;
}

/** Note à enregistrer : texte rogné, nul si vide. */
export function noteToSave(note: string): string | null {
  const text = note.trim();
  return text ? text : null;
}

export const DUPLICATE_NAME_MESSAGE = "Une liste porte déjà ce nom.";

export type ListErrorView = { field: "name"; message: string } | { field: "general"; message: string };

/**
 * Erreur d'API de création ou de modification : nom déjà pris (ou saisie refusée) sous le champ du nom, le reste en message
 * général. Un 409 dit aussi « liste pleine » ou « site archivé » : le code du serveur les distingue.
 */
export function describeListError(error: unknown): ListErrorView {
  if (error instanceof ApiError) {
    // Le code est porté par `errorCode` (client commun) ou par `code` (client des mots-clés).
    const code = error.errorCode ?? errorCode(error);
    if (error.status === 409 && (!code || code === "list_name_taken")) return { field: "name", message: DUPLICATE_NAME_MESSAGE };
    if (error.status === 400 && error.message.trim()) return { field: "name", message: plainMessage(error.message.trim()) ?? "" };
    const message = error.message.trim();
    if (message && message.length <= 400 && !/^Erreur \d{3}$/.test(message)) return { field: "general", message: plainMessage(message) ?? message };
    if (error.status === 401 || error.status === 403) return { field: "general", message: masked(error, "Votre session a expiré ou l’accès est refusé. Reconnectez-vous puis recommencez.") };
    if (error.status === 402 || error.status === 429) return { field: "general", message: masked(error, "Le quota est atteint : patientez avant de recommencer.") };
  }
  return { field: "general", message: masked(error, "L’opération a échoué. Réessayez dans un instant.") };
}

/** Texte de confirmation avant la suppression d'une liste. */
export function deleteConfirmation(): string {
  return "Les mots-clés de la liste sont supprimés avec elle ; ils ne sont pas retirés du suivi des positions.";
}

// ─────────────────────────────────────────────────────────────
// Filtre et tri des listes
// ─────────────────────────────────────────────────────────────

/** Minuscules sans accents ni espaces superflus, pour comparer des saisies. */
export function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type ListSort = "recent" | "alpha";

export const LIST_SORT_OPTIONS: readonly { value: ListSort; label: string }[] = [
  { value: "recent", label: "Récentes d’abord" },
  { value: "alpha", label: "Ordre alphabétique" },
];

export interface ListFilters {
  query: string;
  /** Étiquette choisie ; chaîne vide pour toutes. */
  tag: string;
}

export const EMPTY_LIST_FILTERS: ListFilters = { query: "", tag: "" };

/** Listes dont le nom ou une étiquette contient le texte (sans accents ni casse) et qui portent l'étiquette choisie. */
export function filterLists(lists: readonly KeywordListSummary[], filters: ListFilters): KeywordListSummary[] {
  const query = foldText(filters.query);
  const tag = normalizeTag(filters.tag);
  return lists.filter((list) => {
    if (tag && !list.tags.includes(tag)) return false;
    if (!query) return true;
    return foldText(list.name).includes(query) || list.tags.some((t) => foldText(t).includes(query));
  });
}

/** Tri : récentes d'abord (puis alphabétique à date égale) ou alphabétique. N'altère pas la liste reçue. */
export function sortLists(lists: readonly KeywordListSummary[], sort: ListSort): KeywordListSummary[] {
  const alpha = (a: KeywordListSummary, b: KeywordListSummary) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" });
  return [...lists].sort((a, b) => {
    if (sort === "alpha") return alpha(a, b);
    const ta = Date.parse(a.updatedAt);
    const tb = Date.parse(b.updatedAt);
    const diff = (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    return diff !== 0 ? diff : alpha(a, b);
  });
}

/** Étiquettes de toutes les listes, sans doublon, par ordre alphabétique. */
export function allListTags(lists: readonly KeywordListSummary[]): string[] {
  return [...new Set(lists.flatMap((l) => l.tags))].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
}

const LONG_DATE = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Ancienneté : « à l'instant », « il y a 5 min », « il y a 3 h », « hier », « il y a 2 jours » ; au-delà de 30 jours, la date. */
export function relativeUpdate(iso: string, now: Date = new Date()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "à une date inconnue";
  const diffMs = now.getTime() - t;
  if (diffMs < 60_000) return "à l’instant";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "hier";
  if (days <= 30) return `il y a ${days} jours`;
  return `le ${LONG_DATE.format(new Date(t))}`;
}

const fr = (n: number): string => new Intl.NumberFormat("fr-FR").format(n);

/** « 18 mots-clés », « 1 mot-clé », « Aucun mot-clé ». */
export function keywordCountLabel(count: number): string {
  if (count <= 0) return "Aucun mot-clé";
  return count === 1 ? "1 mot-clé" : `${fr(count)} mots-clés`;
}

/** « 18 mots-clés · mis à jour il y a 2 jours ». */
export function listSummaryText(list: Pick<KeywordListSummary, "itemCount" | "updatedAt">, now: Date = new Date()): string {
  const when = relativeUpdate(list.updatedAt, now);
  return `${keywordCountLabel(list.itemCount)} · mis à jour ${when}`;
}

/** Compteur de résultats du filtre : « 2 listes sur 5 ». */
export function listsCountLabel(shown: number, total: number): string {
  const word = (n: number) => (n > 1 ? "listes" : "liste");
  return shown === total ? `${fr(total)} ${word(total)}` : `${fr(shown)} ${word(shown)} sur ${fr(total)}`;
}

// ─────────────────────────────────────────────────────────────
// Éléments d'une liste
// ─────────────────────────────────────────────────────────────

/** Éléments dont le mot-clé, une étiquette ou la note contient le texte (sans accents ni casse). */
export function filterItems(items: readonly KeywordListItemDto[], query: string): KeywordListItemDto[] {
  const q = foldText(query);
  if (!q) return [...items];
  return items.filter(
    (item) => foldText(item.keyword).includes(q) || item.tags.some((t) => foldText(t).includes(q)) || (item.note !== null && foldText(item.note).includes(q)),
  );
}

/** Remplace un élément par sa version mise à jour (même identifiant). */
export function replaceItem(items: readonly KeywordListItemDto[], updated: KeywordListItemDto): KeywordListItemDto[] {
  return items.map((item) => (item.id === updated.id ? updated : item));
}

/** Retire un élément. */
export function withoutItem(items: readonly KeywordListItemDto[], itemId: string): KeywordListItemDto[] {
  return items.filter((item) => item.id !== itemId);
}

/** Date des chiffres figés : « données du 22/10/2026 » ; à défaut, la date de collecte de la fiche, puis un texte clair. */
export function figuresDateLabel(item: Pick<KeywordListItemDto, "dataAt" | "data">): string {
  const iso = item.dataAt ?? item.data?.collectedAt ?? null;
  return iso ? dataDateLabel(iso) : "chiffres non disponibles";
}

export interface ListColumn {
  key: "keyword" | "volume" | "difficulty" | "intent" | "cpc" | "date" | "tags" | "note" | "actions";
  label: string;
  numeric: boolean;
  /** Masquée sous la largeur « md » (téléphone). */
  hideOnMobile: boolean;
}

/** Colonnes de la table d'une liste ; sur téléphone, seuls le mot-clé, le volume, la difficulté et les actions restent visibles. */
export const LIST_COLUMNS: readonly ListColumn[] = [
  { key: "keyword", label: "Mot-clé", numeric: false, hideOnMobile: false },
  { key: "volume", label: "Volume", numeric: true, hideOnMobile: false },
  { key: "difficulty", label: "Difficulté", numeric: false, hideOnMobile: false },
  { key: "intent", label: "Intention", numeric: false, hideOnMobile: true },
  { key: "cpc", label: "CPC", numeric: true, hideOnMobile: true },
  { key: "date", label: "Date des chiffres", numeric: false, hideOnMobile: true },
  { key: "tags", label: "Étiquettes et note", numeric: false, hideOnMobile: true },
  { key: "actions", label: "Actions", numeric: false, hideOnMobile: false },
];

// ─────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────

export type ListExportFormat = "csv" | "xlsx";

/** Texte sans accents ni caractères spéciaux pour un nom de fichier. */
function slugify(text: string): string {
  return foldText(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/** Nom de fichier de repli : « liste-idees-de-blog-2026-10-22.csv ». `date` au format AAAA-MM-JJ. */
export function listExportFileName(format: ListExportFormat, listName: string, date: string): string {
  const slug = slugify(listName);
  return `liste-${slug ? `${slug}-` : ""}${date}.${format}`;
}

/** Requête d'export d'une liste : colonnes par défaut. */
export function listExportRequest(listId: string, format: ListExportFormat): KeywordExportRequest {
  return { format, columns: [...DEFAULT_EXPORT_COLUMNS], source: { type: "list", listId } };
}
