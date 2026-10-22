/**
 * Logique pure de la barre d'actions de l'écran Idées : conversion des idées en éléments de liste, découpage par lots,
 * plan et bilan des envois vers le suivi ou la rédaction, validation des formulaires, choix des colonnes d'export.
 * Aucune dépendance à React ni au navigateur.
 */
import { describeServiceError, errorStatus } from "@/components/seo/writing/service-error";
import {
  HANDOFF_TARGET_LABELS,
  KEYWORD_EXPORT_COLUMNS,
  MAX_ITEMS_PER_REQUEST,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  createKeywordListSchema,
  normalizeKeyword,
  normalizeTag,
  type AddListItemInput,
  type HandoffTarget,
  type IdeaMode,
  type KeywordExportColumn,
  type KeywordFilter,
  type KeywordHandoff,
  type KeywordIdea,
  type KeywordOverview,
} from "@/lib/seo/keywords-research/types";
import type { AddItemsResult, KeywordExportRequest, KeywordHandoffResult } from "./api-types";

/** Nombre maximal de mots-clés envoyés d'un coup vers le suivi ou la rédaction (la route accepte 20 envois au plus vers la rédaction). */
export const MAX_HANDOFF_KEYWORDS = 20;

/** Recherche qui a produit les idées : mot de départ, pays, langue et filtre en cours. */
export interface IdeasActionSource {
  mode: IdeaMode;
  seed: string;
  locationCode: number;
  languageCode: string;
  /** Limite de la recherche d'origine, renvoyée telle quelle à l'export. */
  limit?: number;
  filter: KeywordFilter;
}

/** Source d'un export d'idées (sans la sélection, ajoutée selon la portée choisie). */
export interface IdeasExportBase {
  type: "ideas";
  mode: IdeaMode;
  seed: string;
  locationCode: number;
  languageCode: string;
  limit?: number;
  filter: KeywordFilter;
}

const plural = (n: number, one: string, many: string): string => (n > 1 ? many : one);
const fr = (n: number): string => new Intl.NumberFormat("fr-FR").format(n);

// ─────────────────────────────────────────────────────────────
// Ajout à une liste
// ─────────────────────────────────────────────────────────────

/**
 * Convertit une idée en élément de liste. Les chiffres connus sont figés dans `data` ; ceux que l'idée ne porte pas
 * (volume mondial, potentiel de trafic) restent nuls, jamais 0. Aucune étiquette.
 */
export function ideaToListItem(
  idea: KeywordIdea,
  source: { locationCode: number; languageCode: string },
  collectedAt: string,
): AddListItemInput {
  const keyword = normalizeKeyword(idea.keyword);
  const data: KeywordOverview = {
    query: keyword,
    locationCode: source.locationCode,
    languageCode: source.languageCode,
    volume: idea.volume,
    globalVolume: null,
    trend: idea.trend ? [...idea.trend] : [],
    difficulty: idea.difficulty,
    difficultyLevel: idea.difficultyLevel,
    intent: idea.intent,
    cpc: idea.cpc,
    competition: idea.competition,
    serpFeatures: [...idea.serpFeatures],
    trafficPotential: null,
    parentTopic: idea.parentTopic ?? null,
    collectedAt,
  };
  return { keyword, locationCode: source.locationCode, languageCode: source.languageCode, data, tags: [] };
}

/** Éléments à ajouter : un par mot-clé normalisé (les doublons sont écartés, le premier est conservé). */
export function ideasToListItems(
  ideas: readonly KeywordIdea[],
  source: { locationCode: number; languageCode: string },
  collectedAt: string,
): AddListItemInput[] {
  const seen = new Set<string>();
  const items: AddListItemInput[] = [];
  for (const idea of ideas) {
    const item = ideaToListItem(idea, source, collectedAt);
    if (!item.keyword || seen.has(item.keyword)) continue;
    seen.add(item.keyword);
    items.push(item);
  }
  return items;
}

/** Découpe en lots de `size` éléments (500 au plus par requête). */
export function chunkItems<T>(items: readonly T[], size: number = MAX_ITEMS_PER_REQUEST): T[][] {
  const step = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) chunks.push(items.slice(i, i + step));
  return chunks;
}

/** Étiquettes saisies séparées par des virgules : normalisées, sans vide ni doublon. */
export function parseTagsInput(text: string): string[] {
  const tags = text.split(/[,;，]/).map(normalizeTag).filter(Boolean);
  return [...new Set(tags)];
}

export type NewListValidation =
  | { ok: true; input: { name: string; tags: string[] } }
  | { ok: false; nameError: string | null; tagsError: string | null };

/** Valide le nom (schéma de création de liste) et les étiquettes d'une nouvelle liste. */
export function validateNewList(name: string, tagsText: string): NewListValidation {
  const tags = parseTagsInput(tagsText);
  let tagsError: string | null = null;
  if (tags.length > MAX_TAGS) tagsError = `Au plus ${MAX_TAGS} étiquettes.`;
  else if (tags.some((tag) => tag.length > MAX_TAG_LENGTH)) tagsError = `Une étiquette ne doit pas dépasser ${MAX_TAG_LENGTH} caractères.`;
  const parsed = createKeywordListSchema.safeParse({ name, tags: tagsError ? [] : tags });
  const nameError = parsed.success ? null : (parsed.error.issues.find((issue) => issue.path[0] === "name")?.message ?? "Le nom de la liste est invalide.");
  if (parsed.success && !tagsError) return { ok: true, input: { name: parsed.data.name, tags: parsed.data.tags } };
  return { ok: false, nameError, tagsError };
}

/** Bilan d'un ajout par lots. `error` est la première erreur rencontrée (les lots suivants ne sont pas envoyés). */
export interface AddBatchesOutcome {
  added: number;
  skipped: number;
  error: unknown | null;
}

/** Envoie les éléments lot après lot ; s'arrête à la première erreur en conservant ce qui a déjà été ajouté. */
export async function addItemsInBatches(
  send: (items: AddListItemInput[]) => Promise<AddItemsResult>,
  items: readonly AddListItemInput[],
): Promise<AddBatchesOutcome> {
  let added = 0;
  let skipped = 0;
  for (const batch of chunkItems(items)) {
    try {
      const result = await send(batch);
      added += result.added;
      skipped += result.skipped;
    } catch (error) {
      return { added, skipped, error };
    }
  }
  return { added, skipped, error: null };
}

/** « 18 ajoutés, 2 déjà dans la liste » ; « Aucun mot-clé ajouté : les 2 étaient déjà dans la liste. » */
export function addResultMessage(added: number, skipped: number): string {
  if (added === 0 && skipped === 0) return "Aucun mot-clé ajouté.";
  if (added === 0) return skipped > 1 ? `Aucun mot-clé ajouté : les ${fr(skipped)} étaient déjà dans la liste.` : "Aucun mot-clé ajouté : il était déjà dans la liste.";
  const addedText = `${fr(added)} ${plural(added, "ajouté", "ajoutés")}`;
  if (skipped === 0) return addedText;
  return `${addedText}, ${fr(skipped)} déjà dans la liste`;
}

export type AddErrorView = { kind: "service" } | { kind: "message"; message: string };

/** Erreur d'ajout : plafond ou service non configuré (encart dédié) ou message lisible. */
export function describeAddError(error: unknown): AddErrorView {
  const status = errorStatus(error);
  if (status === 402 || status === 503) return { kind: "service" };
  if (status === 404) return { kind: "message", message: "Cette liste n’existe plus. Choisissez-en une autre ou créez-en une nouvelle." };
  if (status === 409) return { kind: "message", message: "Une liste porte déjà ce nom. Choisissez un autre nom ou ajoutez les mots-clés à la liste existante." };
  return { kind: "message", message: describeServiceError(error, "labs").message };
}

// ─────────────────────────────────────────────────────────────
// Envoi vers le suivi ou la rédaction
// ─────────────────────────────────────────────────────────────

export type HandoffPlan = { ok: true; requests: KeywordHandoff[] } | { ok: false; message: string };

/** Une demande d'envoi par mot-clé distinct, 10 au plus ; au-delà, un message clair. */
export function planHandoff(
  to: HandoffTarget,
  ideas: readonly KeywordIdea[],
  source: { locationCode: number; languageCode: string },
): HandoffPlan {
  const keywords = [...new Set(ideas.map((idea) => normalizeKeyword(idea.keyword)).filter(Boolean))];
  if (keywords.length === 0) return { ok: false, message: "Sélectionnez au moins un mot-clé dans le tableau." };
  if (keywords.length > MAX_HANDOFF_KEYWORDS) return { ok: false, message: handoffLimitMessage(keywords.length) };
  return { ok: true, requests: keywords.map((keyword) => ({ to, keyword, locationCode: source.locationCode, languageCode: source.languageCode })) };
}

/** Explication quand la sélection dépasse la limite d'envoi. */
export function handoffLimitMessage(count: number): string {
  return `Vous avez sélectionné ${fr(count)} mots-clés : l’envoi vers le suivi ou la rédaction est limité à ${MAX_HANDOFF_KEYWORDS} à la fois. Réduisez la sélection.`;
}

/** Résultat de l'envoi d'un mot-clé : une réponse ou une erreur. */
export type HandoffOutcome = { keyword: string; result: KeywordHandoffResult } | { keyword: string; error: unknown };

/** Envoie les demandes l'une après l'autre ; une erreur n'empêche pas les suivantes. */
export async function sendHandoffs(
  send: (handoff: KeywordHandoff) => Promise<KeywordHandoffResult>,
  requests: readonly KeywordHandoff[],
): Promise<HandoffOutcome[]> {
  const outcomes: HandoffOutcome[] = [];
  for (const request of requests) {
    try {
      outcomes.push({ keyword: request.keyword, result: await send(request) });
    } catch (error) {
      outcomes.push({ keyword: request.keyword, error });
    }
  }
  return outcomes;
}

export interface HandoffSummary {
  created: number;
  existing: number;
  failed: { keyword: string; message: string }[];
  links: { keyword: string; href: string }[];
  /** Phrase de bilan : « Suivre les positions : 3 envoyés, 1 déjà présent, 1 en échec. » */
  text: string;
}

/** Agrège les résultats : créés, déjà présents, échecs avec leur message, liens de destination (sans doublon). */
export function summarizeHandoffs(to: HandoffTarget, outcomes: readonly HandoffOutcome[]): HandoffSummary {
  let created = 0;
  let existing = 0;
  const failed: HandoffSummary["failed"] = [];
  const links: HandoffSummary["links"] = [];
  const seenHrefs = new Set<string>();
  for (const outcome of outcomes) {
    if ("error" in outcome) {
      failed.push({ keyword: outcome.keyword, message: describeServiceError(outcome.error, "ai").message });
      continue;
    }
    if (outcome.result.outcome === "refused") {
      // Rien n'a été ajouté (plafond de mots-clés suivis atteint, mot-clé refusé) : c'est un échec, pas un « déjà présent ».
      failed.push({ keyword: outcome.keyword, message: outcome.result.message });
      continue;
    }
    if (outcome.result.created) created += 1;
    else existing += 1;
    const href = outcome.result.href;
    if (href && !seenHrefs.has(href)) {
      seenHrefs.add(href);
      links.push({ keyword: outcome.keyword, href });
    }
  }
  const parts: string[] = [];
  if (created > 0) parts.push(`${fr(created)} ${plural(created, "envoyé", "envoyés")}`);
  if (existing > 0) parts.push(`${fr(existing)} ${plural(existing, "déjà présent", "déjà présents")}`);
  if (failed.length > 0) parts.push(`${fr(failed.length)} en échec`);
  const text = parts.length > 0 ? `${HANDOFF_TARGET_LABELS[to]} : ${parts.join(", ")}.` : `${HANDOFF_TARGET_LABELS[to]} : rien à envoyer.`;
  return { created, existing, failed, links, text };
}

// ─────────────────────────────────────────────────────────────
// Barre d'actions : textes
// ─────────────────────────────────────────────────────────────

/** « 3 mots-clés sélectionnés » ; « Aucun mot-clé sélectionné ». */
export function selectionLabel(count: number): string {
  if (count <= 0) return "Aucun mot-clé sélectionné";
  return `${fr(count)} ${plural(count, "mot-clé sélectionné", "mots-clés sélectionnés")}`;
}

/** Explication des boutons qui dépendent de la sélection ; nulle quand ils sont utilisables. */
export function selectionHint(count: number): string | null {
  if (count <= 0) return "Cochez des lignes du tableau pour pouvoir les ajouter à une liste, les suivre ou rédiger un contenu.";
  if (count > MAX_HANDOFF_KEYWORDS) return handoffLimitMessage(count);
  return null;
}

// ─────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────

export type ExportFormat = "csv" | "xlsx";
export type ExportScope = "selection" | "filtered";

export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = { csv: "CSV (tableur, texte)", xlsx: "XLSX (Excel)" };

const COLUMN_IDS: readonly KeywordExportColumn[] = KEYWORD_EXPORT_COLUMNS.map((column) => column.id);

/** Colonnes dans l'ordre des fichiers, sans doublon ni identifiant inconnu. */
export function orderColumns(columns: Iterable<KeywordExportColumn>): KeywordExportColumn[] {
  const wanted = new Set(columns);
  return COLUMN_IDS.filter((id) => wanted.has(id));
}

/** Coche ou décoche une colonne ; la dernière colonne cochée ne peut pas être décochée. */
export function toggleColumn(columns: readonly KeywordExportColumn[], id: KeywordExportColumn, checked: boolean): KeywordExportColumn[] {
  const current = orderColumns(columns);
  if (checked) return orderColumns([...current, id]);
  if (current.length <= 1 && current.includes(id)) return current;
  return current.filter((column) => column !== id);
}

/** Portée proposée au départ : la sélection si elle existe, sinon tous les résultats filtrés. */
export function defaultScope(selectedCount: number): ExportScope {
  return selectedCount > 0 ? "selection" : "filtered";
}

/** Portée effectivement utilisable (une sélection vide retombe sur les résultats filtrés). */
export function effectiveScope(scope: ExportScope, selectedCount: number): ExportScope {
  return scope === "selection" && selectedCount <= 0 ? "filtered" : scope;
}

export type ExportBuild = { ok: true; request: KeywordExportRequest } | { ok: false; message: string };

/** Requête d'export : la sélection envoie `keywords`, les résultats filtrés n'en envoient pas. */
export function buildExportRequest(input: {
  format: ExportFormat;
  columns: readonly KeywordExportColumn[];
  scope: ExportScope;
  source: IdeasExportBase;
  selectedKeywords: readonly string[];
  filteredCount: number;
}): ExportBuild {
  const columns = orderColumns(input.columns);
  if (columns.length === 0) return { ok: false, message: "Cochez au moins une colonne à exporter." };
  if (input.scope === "selection") {
    const keywords = [...new Set(input.selectedKeywords.map(normalizeKeyword).filter(Boolean))];
    if (keywords.length === 0) return { ok: false, message: "La sélection est vide : choisissez des mots-clés dans le tableau ou exportez tous les résultats filtrés." };
    return { ok: true, request: { format: input.format, columns, source: { ...input.source, keywords } } };
  }
  if (input.filteredCount <= 0) return { ok: false, message: "Aucun résultat à exporter avec ces filtres." };
  return { ok: true, request: { format: input.format, columns, source: { ...input.source } } };
}

/** Nom de fichier de repli : « mots-cles-velo-route-2026-10-22.csv ». `date` au format AAAA-MM-JJ. */
export function fallbackFileName(format: ExportFormat, seed: string, date: string): string {
  const slug = seed
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `mots-cles-${slug ? `${slug}-` : ""}${date}.${format}`;
}

/** Texte de synthèse : « CSV · 12 mots-clés sélectionnés · 7 colonnes ». */
export function exportSummary(input: { format: ExportFormat; scope: ExportScope; selectedCount: number; filteredCount: number; columnCount: number }): string {
  const count = input.scope === "selection" ? input.selectedCount : input.filteredCount;
  const what = input.scope === "selection" ? plural(count, "mot-clé sélectionné", "mots-clés sélectionnés") : plural(count, "résultat filtré", "résultats filtrés");
  return `${input.format.toUpperCase()} · ${fr(count)} ${what} · ${fr(input.columnCount)} ${plural(input.columnCount, "colonne", "colonnes")}`;
}
