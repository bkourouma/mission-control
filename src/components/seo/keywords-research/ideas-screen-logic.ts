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
import { isThinIdeasCount, marketName, referenceMarketFor } from "@/lib/seo/keywords-research/reference-market";
import type { IdeasFetched, IdeasQuery, KeywordsApi } from "./api-types";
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

// ─────────────────────────────────────────────────────────────
// Peu de données : élargissement à un marché de référence
// ─────────────────────────────────────────────────────────────

/** Proposition d'élargissement d'une recherche qui rend trop peu d'idées dans le pays visé. */
export interface WideningOffer {
  /** « Peu de données de recherche pour la Côte d'Ivoire : 1 idée seulement dans ce mode. » */
  title: string;
  /** Explication et conséquences (volumes du marché de référence, coût, rien sans clic). */
  detail: string;
  /** Libellé du bouton, devis compris : « Élargir à la France (≈ 0,0960 $ au plus) ». */
  buttonLabel: string;
  /** Marché de référence : « France ». */
  marketName: string;
  /** Devis affiché : coût au plus de la recherche élargie (même mode, même limite ; rien si elle est en mémoire). */
  estimateUsd: number;
  /** Recherche à lancer au clic : même mot de départ, même mode, même langue et même limite, lieu du marché de référence. */
  query: IdeasQuery;
}

/**
 * Proposition d'élargissement d'un résultat d'idées, ou null : assez d'idées (`THIN_IDEAS_THRESHOLD` ou plus), pas de
 * marché de référence pour la langue, ou pays visé déjà égal à ce marché. Fonction pure : elle ne lance rien.
 * Le devis est celui d'une recherche de ce mode et de cette limite (le prix ne dépend pas du pays).
 */
export function wideningOffer(result: Pick<IdeasFetched, "seed" | "mode" | "locationCode" | "languageCode" | "limit" | "ideas" | "estimatedCostUsd">): WideningOffer | null {
  if (!isThinIdeasCount(result.ideas.length)) return null;
  const reference = referenceMarketFor(result.languageCode, result.locationCode);
  if (!reference) return null;
  const here = marketName(result.locationCode);
  const target = here ? here.withArticle : "ce pays";
  const count = result.ideas.length;
  const found = count === 0 ? "aucune idée dans ce mode" : count === 1 ? "1 idée seulement dans ce mode" : `${formatCount(count)} idées seulement dans ce mode`;
  const usd = Math.max(0, result.estimatedCostUsd);
  const cost = formatUsd(usd);
  const query: IdeasQuery = {
    query: result.seed,
    locationCode: reference.locationCode,
    languageCode: result.languageCode,
    mode: result.mode,
    ...(result.limit !== undefined ? { limit: result.limit } : {}),
  };
  return {
    title: `Peu de données de recherche pour ${target} : ${found}.`,
    detail:
      `Le fournisseur de données mesure peu de recherches sur ce marché. Vous pouvez élargir ${reference.toName}, marché de référence de la même langue : ` +
      `les idées trouvées seront étiquetées « ${reference.name} » et leurs volumes seront ceux ${reference.ofName}, pas ceux ${here ? here.ofName : "du pays visé"}. ` +
      `Coût au plus ${cost} (rien si cette recherche est déjà en mémoire) ; rien n’est lancé sans votre clic.`,
    buttonLabel: `Élargir ${reference.toName} (≈ ${cost} au plus)`,
    marketName: reference.name,
    estimateUsd: usd,
    query,
  };
}

/** Lance la recherche élargie d'une proposition : UN appel à `fetchIdeas`, seulement quand l'utilisateur l'a demandé. */
export function widenIdeas(api: Pick<KeywordsApi, "fetchIdeas">, offer: Pick<WideningOffer, "query">): Promise<IdeasFetched> {
  return api.fetchIdeas(offer.query);
}

/** « Volumes mensuels mesurés en France » : légende des idées élargies. */
export function widenedVolumesLabel(result: Pick<IdeasFetched, "locationCode">): string {
  const market = marketName(result.locationCode);
  return market ? `Volumes mensuels mesurés ${market.inName}` : "Volumes mensuels du marché de référence";
}

/**
 * Compteur : « 312 idées sur 700 chargées (1 240 disponibles chez le fournisseur) ». La parenthèse n'apparaît que si
 * le fournisseur en détient davantage que ce qui est chargé.
 */
export function ideasCountLabel(visible: number, loaded: number, total: number): string {
  const base = `${formatCount(visible)} ${visible > 1 ? "idées" : "idée"} sur ${formatCount(loaded)} ${loaded > 1 ? "chargées" : "chargée"}`;
  return total > loaded ? `${base} (${formatCount(total)} disponibles chez le fournisseur)` : base;
}
