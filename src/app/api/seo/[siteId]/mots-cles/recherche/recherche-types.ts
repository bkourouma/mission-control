/**
 * Forme des réponses de la recherche de mots-clés renvoyées par les routes `recherche/*`.
 * Module PUR (types seulement, aucun import serveur) : importable par les écrans comme par les routes.
 */
import type { IdeaMode, KeywordCluster, KeywordIdea } from "@/lib/seo/keywords-research/types";

/**
 * Vue d'une recherche d'idées : le moteur renvoie TOUTES les idées du mode, la route filtre, trie et pagine côté serveur.
 * Enveloppée dans `KeywordEnvelope<IdeasView>` ; `data` reste nul tant qu'il n'y a aucune donnée.
 */
export interface IdeasView {
  mode: IdeaMode;
  /** Mot-clé de départ (normalisé). */
  seed: string;
  locationCode: number;
  languageCode: string;
  /** Nombre total d'idées disponibles chez le fournisseur. */
  providerTotal: number;
  /** Idées récupérées pour ce mode, avant filtre. */
  fetchedCount: number;
  /** Idées restantes après filtre, toutes pages confondues. */
  filteredCount: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Tri appliqué, au format « volume:desc ». */
  sort: string;
  /** Idées de la page demandée. */
  ideas: KeywordIdea[];
  /** Groupes calculés sur TOUTES les idées filtrées ; nul si les groupes n'ont pas été demandés. */
  clusters: KeywordCluster[] | null;
  estimatedCostUsd: number;
  actualCostUsd: number;
  fromCache: boolean;
  collectedAt: string;
}
