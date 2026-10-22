/**
 * Point d'injection des notes en direct (calculées par `src/lib/seo/writing/scoring/**`, fonctions pures).
 *
 * `getContentScorer()` renvoie le calcul réel des notes : les moteurs l'appellent ici, en un seul endroit,
 * et les tests peuvent le remplacer par un faux calcul.
 */
import { scoreContent } from "./scoring";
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
  return (input) => scoreContent(input);
}
