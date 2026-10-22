/**
 * Point d'injection des notes en direct (calculées par `src/lib/seo/writing/scoring/**`, fonctions pures).
 *
 * Tant que le calcul n'est pas branché, `getContentScorer()` renvoie null et le moteur répond sans notes
 * (`scores: null`). Le branchement se fait ici, en un seul endroit.
 */
import type { ContentBrief, ContentScores } from "./types";

export interface ScoreContentInput {
  /** Contenu HTML (ou texte brut) à noter. */
  html: string;
  brief: ContentBrief;
  /** Mot-clé cible. */
  keyword: string;
  /** Titre de la page ou du document. */
  title: string;
  /** Domaine du site (pour compter les liens internes). */
  siteDomain: string;
}

export type ScoreContentFn = (input: ScoreContentInput) => ContentScores;

export function getContentScorer(): ScoreContentFn | null {
  return null;
}
