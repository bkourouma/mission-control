/**
 * Logique pure de l'écran Idées : résultats conservés par mode, idées visibles, sélection, source d'export,
 * lecture des paramètres d'adresse et libellés. Aucune dépendance à React.
 */
import { formatCount } from "@/components/seo/ui/format";
import {
  MAX_KEYWORD_LENGTH,
  applyKeywordFilter,
  isIdeaMode,
  normalizeKeyword,
  type IdeaMode,
  type KeywordCluster,
  type KeywordFilter,
  type KeywordIdea,
  type KeywordIdeasResult,
} from "@/lib/seo/keywords-research/types";
import type { IdeasFetched } from "./api-types";
import { clusterKeywordSet } from "./cluster-logic";
import { dataDateLabel, formatUsd } from "./keyword-format";

/** Mode ouvert quand l'adresse n'en précise pas. */
export const DEFAULT_IDEA_MODE: IdeaMode = "broad";

/** Un résultat par mode (ou aucun). */
export type ModeResults = Record<IdeaMode, IdeasFetched | undefined>;

export function emptyModeResults(): ModeResults {
  return { broad: undefined, phrase: undefined, exact: undefined, related: undefined, suggestions: undefined, questions: undefined };
}

/** Nouveaux résultats avec celui du mode du résultat remplacé (les autres modes sont conservés). */
export function withResult(results: ModeResults, result: IdeasFetched): ModeResults {
  return { ...results, [result.mode]: result };
}

/** Recherche qui a produit les résultats : mot de départ, pays et langue. */
export interface IdeasSearch {
  seed: string;
  locationCode: number;
  languageCode: string;
}

/** Vrai si deux recherches sont identiques (mot de départ comparé sans tenir compte de la casse). */
export function sameSearch(a: IdeasSearch | null, b: IdeasSearch | null): boolean {
  if (!a || !b) return a === b;
  return a.seed.toLowerCase() === b.seed.toLowerCase() && a.locationCode === b.locationCode && a.languageCode === b.languageCode;
}

/** Idées visibles : celles qui passent le filtre ET appartiennent au groupe sélectionné (toutes si aucun groupe). */
export function visibleIdeas(ideas: readonly KeywordIdea[], filter: KeywordFilter, cluster: KeywordCluster | null): KeywordIdea[] {
  const filtered = applyKeywordFilter(ideas, filter);
  if (!cluster) return filtered;
  const inCluster = clusterKeywordSet(cluster);
  return filtered.filter((idea) => inCluster.has(idea.keyword));
}

/** Sélection restreinte aux idées encore présentes ; le même ensemble est renvoyé s'il n'y a rien à retirer. */
export function restrictSelection(selected: ReadonlySet<string>, ideas: readonly KeywordIdea[]): ReadonlySet<string> {
  if (selected.size === 0) return selected;
  const present = new Set(ideas.map((idea) => idea.keyword));
  let allPresent = true;
  for (const keyword of selected) {
    if (!present.has(keyword)) {
      allPresent = false;
      break;
    }
  }
  if (allPresent) return selected;
  return new Set([...selected].filter((keyword) => present.has(keyword)));
}

/** Idées sélectionnées, dans l'ordre d'affichage. */
export function selectedIdeas(ideas: readonly KeywordIdea[], selected: ReadonlySet<string>): KeywordIdea[] {
  return ideas.filter((idea) => selected.has(idea.keyword));
}

/** Source transmise à la barre d'actions pour l'export. */
export interface IdeasExportSource {
  mode: IdeaMode;
  seed: string;
  locationCode: number;
  languageCode: string;
  limit?: number;
  filter: KeywordFilter;
}

export function buildExportSource(result: IdeasFetched, filter: KeywordFilter): IdeasExportSource {
  return { mode: result.mode, seed: result.seed, locationCode: result.locationCode, languageCode: result.languageCode, limit: result.limit, filter };
}

type ParamValue = string | string[] | undefined;
const firstOf = (value: ParamValue): string | undefined => (Array.isArray(value) ? value[0] : value);

/** Mot de départ lu dans `?mot=` : normalisé et borné ; undefined s'il est absent ou vide. */
export function seedFromParam(value: ParamValue): string | undefined {
  const first = firstOf(value);
  if (typeof first !== "string") return undefined;
  const keyword = normalizeKeyword(first);
  return keyword ? keyword.slice(0, MAX_KEYWORD_LENGTH) : undefined;
}

/** Mode lu dans `?mode=` ; undefined s'il est absent ou inconnu. */
export function modeFromParam(value: ParamValue): IdeaMode | undefined {
  const first = firstOf(value);
  return isIdeaMode(first) ? first : undefined;
}

/** Origine des données : « Données du 22/10/2026 (en mémoire, gratuit) » ou « Coût réel : 0,0120 $ ». */
export function resultOriginLabel(result: Pick<KeywordIdeasResult, "fromCache" | "collectedAt" | "actualCostUsd">): string {
  if (result.fromCache) {
    const label = dataDateLabel(result.collectedAt);
    return `${label.charAt(0).toUpperCase()}${label.slice(1)} (en mémoire, gratuit)`;
  }
  return `Coût réel : ${formatUsd(result.actualCostUsd)}`;
}

/**
 * Compteur : « 312 idées sur 700 chargées (1 240 disponibles chez le fournisseur) ». La parenthèse n'apparaît que si
 * le fournisseur en détient davantage que ce qui est chargé.
 */
export function ideasCountLabel(visible: number, loaded: number, total: number): string {
  const base = `${formatCount(visible)} ${visible > 1 ? "idées" : "idée"} sur ${formatCount(loaded)} ${loaded > 1 ? "chargées" : "chargée"}`;
  return total > loaded ? `${base} (${formatCount(total)} disponibles chez le fournisseur)` : base;
}
