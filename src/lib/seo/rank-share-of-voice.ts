/**
 * Part de voix (F4) : part des clics ESTIMÉS que capte le site parmi lui-même et les concurrents suivis, sur les mots-clés suivis.
 * PUR : aucun import de Prisma ni de Node. C'est une estimation (volume de recherche × taux de clic moyen de la position), pas une mesure.
 *
 * Formule, pour un jeu de mots-clés relevés une semaine donnée :
 *   clics(domaine)  = Σ poids × CTR(position du domaine), poids = volume (voir `keywordWeights`) ;
 *   part de voix    = clics(site) ÷ (clics(site) + Σ clics(concurrent suivi)) × 100, une décimale ;
 *   dénominateur nul (personne n'est classé) ou aucun concurrent suivi : null (affiché « — » ou indicateur masqué).
 *
 * - position du site : `SeoRankCheck.position` ; position d'un concurrent : son meilleur rang (le plus petit) parmi les entrées de
 *   `results` dont le domaine est le concurrent ou l'un de ses sous-domaines ; null = absent du relevé (0 clic) ;
 * - un concurrent sans ligne pour une semaine (relevé ancien réduit par la rétention, ou domaine suivi depuis peu) compte 0 clic ;
 * - la courbe CTR est celle de `rank-ctr.ts` (source unique) : courbe standard par défaut, ou courbe calibrée du site passée en
 *   paramètre (`ctr`), appliquée au site ET aux concurrents (même courbe pour tous : le rapport reste comparable).
 */
import { hostMatchesDomain } from "@/lib/dataforseo/domain";
import { ctrAt, type CtrFn } from "@/lib/seo/rank-ctr";
import { keywordWeights, round1 } from "@/lib/seo/rank-metrics-core";
import type { RankResult } from "@/lib/seo/rank-types";

/** Un mot-clé relevé : sa position, son volume et la position de chaque concurrent suivi (même ordre que la liste des concurrents). */
export interface ShareOfVoiceRow {
  position: number | null;
  volume: number | null;
  /** Meilleur rang de chaque concurrent suivi ; null = absent. Liste vide = aucun concurrent suivi. */
  competitorRanks: readonly (number | null)[];
}

/** Meilleur rang (le plus petit) de chaque domaine dans `results` ; sous-domaines compris, jamais de faux positif « xdomaine.com ». */
export function bestRanksByDomain(results: readonly RankResult[], domains: readonly string[]): Record<string, number | null> {
  const best: Record<string, number | null> = Object.fromEntries(domains.map((d) => [d, null]));
  for (const [rank, host] of results) {
    for (const d of domains) {
      const current = best[d];
      if (hostMatchesDomain(host, d) && (current === null || rank < current)) best[d] = rank;
    }
  }
  return best;
}

/** Part de voix en % (0-100, une décimale) ; null si aucun concurrent suivi ou si personne n'est classé. `ctr` : courbe (défaut standard). */
export function shareOfVoicePct(rows: readonly ShareOfVoiceRow[], ctr: CtrFn = ctrAt): number | null {
  if (rows.length === 0 || rows.every((r) => r.competitorRanks.length === 0)) return null;
  const weights = keywordWeights(rows);
  let site = 0;
  let competitors = 0;
  rows.forEach((row, i) => {
    site += weights[i] * ctr(row.position);
    for (const rank of row.competitorRanks) competitors += weights[i] * ctr(rank);
  });
  const total = site + competitors;
  return total > 0 ? round1((site / total) * 100) : null;
}
