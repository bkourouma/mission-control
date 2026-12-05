/**
 * Calcul des notes en direct de l'éditeur, fondé sur le moteur de notes (`@/lib/seo/writing/scoring`).
 *
 * Un seul scoreur persistant est créé pour tout le module : il garde en mémoire, phrase par phrase, ce qu'il a déjà
 * calculé. À chaque frappe, seule la phrase modifiée est recalculée ; le reste n'est qu'une agrégation. Les résultats
 * sont partagés avec ce cache : deux appels identiques renvoient les mêmes objets, qu'il ne faut jamais modifier.
 */
import { createContentScorer } from "@/lib/seo/writing/scoring";
import type { ComputeAnalysis, ComputeScores } from "./api-types";

const scorer = createContentScorer();

/** Notes et détail (positions des phrases, statistiques du texte) d'un contenu HTML d'éditeur. */
export const computeLiveAnalysis: ComputeAnalysis = ({ html, title, keyword, brief, siteDomain, targetTone, knownInternalUrls, knownInternalUrlsTruncated }) =>
  // Un titre ou un mot-clé vide équivaut à « absent » : le premier H1 et le mot-clé du brief prennent le relais.
  scorer.analyze({ html, title: title.trim() || undefined, keyword: keyword.trim() || undefined, brief, siteDomain, targetTone, knownInternalUrls, knownInternalUrlsTruncated });

/** Notes d'un contenu HTML d'éditeur (contrat `ContentScores`). */
export const computeLiveScores: ComputeScores = (input) => computeLiveAnalysis(input).scores;
