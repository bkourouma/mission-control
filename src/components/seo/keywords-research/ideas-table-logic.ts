/**
 * Logique pure de la table des idées : tri, pagination, sélection. Aucune dépendance à React.
 * La sélection est faite sur la clé `idea.keyword`. Les fonctions ne modifient jamais leurs arguments.
 */
import type { KeywordIdea } from "@/lib/seo/keywords-research/types";

export type IdeaSortKey = "keyword" | "volume" | "difficulty" | "cpc" | "wordCount";
export type SortDirection = "asc" | "desc";
export interface IdeaSort {
  key: IdeaSortKey;
  direction: SortDirection;
}

/** Libellés des colonnes triables (en-têtes de la table et libellés d'accessibilité). */
export const SORT_LABELS: Record<IdeaSortKey, string> = {
  keyword: "Mot-clé",
  volume: "Volume",
  difficulty: "KD",
  cpc: "CPC",
  wordCount: "Mots",
};

export const PAGE_SIZE_OPTIONS: readonly number[] = [10, 25, 50, 100];
export const DEFAULT_PAGE_SIZE = 25;

// Un collateur construit une seule fois : bien plus rapide que `localeCompare` répété sur 1 000 lignes
// (même ordre que `localeCompare("fr")`).
const FRENCH_COLLATOR = new Intl.Collator("fr");

function numericValue(idea: KeywordIdea, key: Exclude<IdeaSortKey, "keyword">): number | null {
  const value = idea[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Idées triées (tri stable). Mot-clé : ordre alphabétique français. Les valeurs inconnues (nulles) vont toujours
 * en fin de liste, quel que soit le sens. Sans tri, l'ordre d'origine est conservé.
 */
export function sortIdeas(ideas: readonly KeywordIdea[], sort: IdeaSort | null): KeywordIdea[] {
  if (!sort) return [...ideas];
  const sign = sort.direction === "asc" ? 1 : -1;
  const { key } = sort;
  const indexed = ideas.map((idea, index) => ({ idea, index }));
  indexed.sort((a, b) => {
    let result: number;
    if (key === "keyword") {
      result = sign * FRENCH_COLLATOR.compare(a.idea.keyword, b.idea.keyword);
    } else {
      const va = numericValue(a.idea, key);
      const vb = numericValue(b.idea, key);
      if (va === null && vb === null) return a.index - b.index;
      if (va === null) return 1;
      if (vb === null) return -1;
      result = sign * (va - vb);
    }
    return result !== 0 ? result : a.index - b.index;
  });
  return indexed.map((entry) => entry.idea);
}

/** Sens proposé au premier clic : alphabétique croissant pour le mot-clé, décroissant (le plus grand d'abord) pour les chiffres. */
export function defaultDirection(key: IdeaSortKey): SortDirection {
  return key === "keyword" ? "asc" : "desc";
}

/** Tri après un clic sur un en-tête : autre colonne → sens par défaut ; même colonne → inversion, puis retour à l'ordre d'origine. */
export function nextSort(current: IdeaSort | null, key: IdeaSortKey): IdeaSort | null {
  if (!current || current.key !== key) return { key, direction: defaultDirection(key) };
  if (current.direction === defaultDirection(key)) return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  return null;
}

/** Valeur de `aria-sort` d'une colonne. */
export function ariaSortFor(sort: IdeaSort | null, key: IdeaSortKey): "ascending" | "descending" | "none" {
  if (!sort || sort.key !== key) return "none";
  return sort.direction === "asc" ? "ascending" : "descending";
}

// ── Pagination ──

/** Nombre de pages (au moins 1, même sans ligne). */
export function pageCount(total: number, pageSize: number): number {
  if (!(pageSize > 0) || total <= 0) return 1;
  return Math.ceil(total / pageSize);
}

/** Page ramenée dans l'intervalle (indices à partir de 0). */
export function clampPage(page: number, total: number, pageSize: number): number {
  if (!Number.isFinite(page)) return 0;
  return Math.min(Math.max(0, Math.trunc(page)), pageCount(total, pageSize) - 1);
}

/** Lignes d'une page. */
export function pageSlice<T>(rows: readonly T[], page: number, pageSize: number): T[] {
  const safe = clampPage(page, rows.length, pageSize);
  return rows.slice(safe * pageSize, safe * pageSize + pageSize);
}

/** Bornes affichées « 26–50 sur 312 » (numérotation à partir de 1) ; `from` et `to` valent 0 sans ligne. */
export function pageRange(page: number, total: number, pageSize: number): { from: number; to: number; total: number } {
  if (total <= 0) return { from: 0, to: 0, total: 0 };
  const safe = clampPage(page, total, pageSize);
  return { from: safe * pageSize + 1, to: Math.min(total, (safe + 1) * pageSize), total };
}

// ── Sélection ──

/** Nouvel ensemble avec le mot-clé ajouté s'il manquait, retiré sinon. */
export function toggleKeyword(selected: ReadonlySet<string>, keyword: string): Set<string> {
  const next = new Set(selected);
  if (next.has(keyword)) next.delete(keyword);
  else next.add(keyword);
  return next;
}

export type PageSelectionState = "checked" | "indeterminate" | "empty";

/** État de la case « tout sélectionner sur la page » : coché si toutes les lignes le sont, indéterminé si quelques-unes. */
export function pageSelectionState(pageKeywords: readonly string[], selected: ReadonlySet<string>): PageSelectionState {
  if (pageKeywords.length === 0) return "empty";
  let count = 0;
  for (const keyword of pageKeywords) if (selected.has(keyword)) count += 1;
  if (count === 0) return "empty";
  return count === pageKeywords.length ? "checked" : "indeterminate";
}

/** Coche toute la page, sauf si elle l'est déjà entièrement : elle est alors décochée (les autres pages restent intactes). */
export function togglePageSelection(selected: ReadonlySet<string>, pageKeywords: readonly string[]): Set<string> {
  const next = new Set(selected);
  if (pageSelectionState(pageKeywords, selected) === "checked") {
    for (const keyword of pageKeywords) next.delete(keyword);
  } else {
    for (const keyword of pageKeywords) next.add(keyword);
  }
  return next;
}

/** Sélectionne toutes les idées données (les idées filtrées, pas seulement la page). */
export function selectAllIdeas(ideas: readonly KeywordIdea[]): Set<string> {
  return new Set(ideas.map((idea) => idea.keyword));
}

/** Désélectionne tout. */
export function clearSelection(): Set<string> {
  return new Set<string>();
}

/** Nombre d'idées affichées qui sont sélectionnées (une sélection plus ancienne, hors liste, ne compte pas). */
export function countSelected(ideas: readonly KeywordIdea[], selected: ReadonlySet<string>): number {
  if (selected.size === 0) return 0;
  let count = 0;
  for (const idea of ideas) if (selected.has(idea.keyword)) count += 1;
  return count;
}

/** Libellé du décompte : « 0 sélectionné », « 1 sélectionné », « 12 sélectionnés ». */
export function selectedLabel(count: number): string {
  return `${new Intl.NumberFormat("fr-FR").format(count)} ${count > 1 ? "sélectionnés" : "sélectionné"}`;
}
