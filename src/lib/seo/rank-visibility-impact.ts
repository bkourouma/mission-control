/**
 * Décomposition de l'indice de VISIBILITÉ de l'écran Positions (Paysage) par mot-clé. PUR : aucun accès à la base, que des tableaux
 * en mémoire (même `RankDataset` que `buildLandscapeView`). Utilisé par l'outil du chat `lire_indice_visibilite`.
 *
 * Même règle que l'écran (`computeIndicators`, `rank-metrics-core.ts`) : visibilité = Σ(poids × CTR de la position) ÷ Σ poids × 100,
 * poids = volume de recherche (mot-clé sans volume : médiane des volumes connus ; aucun volume connu : 1 pour tous), CTR = courbe du
 * jeu de données (calibrée sur le site, sinon standard). Les mots-clés retenus sont les mêmes que ceux de l'écran : le dernier relevé
 * de chaque mot-clé dans la période courante (`selectLatest`) et, pour la valeur précédente, dans la période précédente.
 *
 * Contribution d'un mot-clé = poids × CTR ÷ Σ poids × 100 (en POINTS de visibilité) ; la somme des contributions est la visibilité
 * (à l'arrondi près). La variation d'un mot-clé = contribution maintenant − contribution avant ; la somme des variations est la variation
 * de visibilité. Un mot-clé relevé d'un seul côté (nouveau ou plus relevé) compte 0 de l'autre côté. NB : une variation non nulle sans
 * changement de position vient du changement de poids relatif des autres mots-clés (le dénominateur Σ poids change).
 *
 * Comme l'écran, un mot-clé non mesuré (`isExcludedRankPoint`) n'entre dans aucun chiffre de sa période : il n'est jamais compté comme
 * absent. Le nombre écarté est donné par `excludedKeywords` et `previousExcludedKeywords`.
 */
import type { CtrFn } from "@/lib/seo/rank-ctr";
import { buildIndex, isExcludedRankPoint, keywordWeights, resolveWindow, round1, selectLatest, toIndicatorInputs, type Selected } from "@/lib/seo/rank-metrics-core";
import { ctrOfDataset } from "@/lib/seo/rank-metrics";
import type { RankDataset } from "@/lib/seo/rank-metrics-types";
import type { IsoDay } from "@/lib/seo/rank-types";

export interface VisibilityKeywordImpact {
  keywordId: string;
  query: string;
  /** Volume de recherche mensuel connu (`SeoKeywordMetric.volume`) ; null = inconnu (le poids est alors estimé). */
  volume: number | null;
  /** Poids utilisé dans l'indice (maintenant) : le volume, sinon la médiane des volumes connus, sinon 1. */
  weight: number | null;
  /** Vrai quand le volume est inconnu et que le poids est estimé. */
  weightEstimated: boolean;
  position: number | null;
  previousPosition: number | null;
  /** Taux de clic (0..1) de la position, selon la courbe de l'écran ; null si le mot-clé n'est pas relevé de ce côté. */
  ctr: number | null;
  previousCtr: number | null;
  /** Contribution en points de visibilité (0..100), maintenant et avant ; 0 quand le mot-clé n'est pas relevé de ce côté. */
  contributionPoints: number;
  previousContributionPoints: number;
  /** contribution maintenant − avant (points) : négatif = ce mot-clé fait BAISSER l'indice. */
  variationPoints: number;
  /** Relevé présent aux deux périodes (sinon le mot-clé est entré ou sorti de la sélection). */
  inBoth: boolean;
  /** Mesuré à la période précédente, relevé mais non mesuré sur la période courante (ni absent, ni retiré du suivi). */
  notMeasuredNow: boolean;
  /** Mesuré sur la période courante, relevé mais non mesuré à la période précédente : sa contribution n'est pas un gain de positions. */
  notMeasuredBefore: boolean;
  week: IsoDay | null;
  previousWeek: IsoDay | null;
}

export interface VisibilityImpact {
  /** Visibilité maintenant / avant, arrondie à 1 décimale comme l'écran (`computeIndicators`) ; null sans relevé. */
  value: number | null;
  previous: number | null;
  /** Écart d'affichage de l'écran (`kpiAbsolute`) : value − previous arrondi à 1 décimale ; null sans comparaison. */
  variationPoints: number | null;
  /** Semaine de fin de la période courante et de la période précédente. */
  week: IsoDay | null;
  previousWeek: IsoDay | null;
  checkedKeywords: number;
  previousCheckedKeywords: number;
  /** Mots-clés non mesurés, exclus du calcul, maintenant / avant. */
  excludedKeywords: number;
  previousExcludedKeywords: number;
  /** Mots-clés sans volume connu (poids estimé), maintenant. */
  keywordsWithoutVolume: number;
  rows: VisibilityKeywordImpact[];
}

interface Side {
  sel: Selected;
  weight: number;
  contribution: number;
  ctr: number;
}

function sideOf(sel: readonly Selected[], ctr: CtrFn): { total: number; value: number | null; map: Map<string, Side> } {
  const map = new Map<string, Side>();
  if (sel.length === 0) return { total: 0, value: null, map };
  const weights = keywordWeights(toIndicatorInputs(sel));
  const sum = weights.reduce((a, b) => a + b, 0);
  let weighted = 0;
  sel.forEach((s, i) => {
    const c = ctr(s.point.position);
    weighted += weights[i] * c;
    map.set(s.keyword.id, { sel: s, weight: weights[i], ctr: c, contribution: (weights[i] * c * 100) / sum });
  });
  return { total: sel.length, value: round1((weighted / sum) * 100), map };
}

const arrondi2 = (n: number): number => Math.round(n * 100) / 100;

/** Décomposition de la visibilité de la vue Paysage par mot-clé (voir l'en-tête). `value`/`previous` sont ceux de `buildLandscapeView`. */
export function buildVisibilityImpact(ds: RankDataset): VisibilityImpact {
  const idx = buildIndex(ds);
  const win = resolveWindow(ds, idx);
  const ctr = ctrOfDataset(ds);
  const all = selectLatest(idx, win.endWeek, win.weeks[0] ?? null);
  const sel = all.filter((s) => !isExcludedRankPoint(s.point));
  const now = sideOf(sel, ctr);
  const unmeasuredNow = new Set(all.filter((s) => isExcludedRankPoint(s.point)).map((s) => s.keyword.id));
  let unmeasuredBefore = new Set<string>();
  let before: ReturnType<typeof sideOf> = { total: 0, value: null, map: new Map() };
  let previousWeek: IsoDay | null = null;
  if (win.previousWeeks.length > 0) {
    previousWeek = win.previousWeeks[win.previousWeeks.length - 1];
    const allBefore = selectLatest(idx, previousWeek, win.previousWeeks[0]);
    const selBefore = allBefore.filter((s) => !isExcludedRankPoint(s.point));
    unmeasuredBefore = new Set(allBefore.filter((s) => isExcludedRankPoint(s.point)).map((s) => s.keyword.id));
    before = sideOf(selBefore, ctr);
  }
  const ids = new Set<string>([...now.map.keys(), ...before.map.keys()]);
  const rows: VisibilityKeywordImpact[] = [];
  for (const id of ids) {
    const a = now.map.get(id);
    const b = before.map.get(id);
    const ref = (a ?? b) as Side;
    const volume = ref.sel.volume;
    rows.push({
      keywordId: id,
      query: ref.sel.keyword.query,
      volume,
      weight: a ? a.weight : null,
      weightEstimated: a ? a.sel.volume === null : false,
      position: a ? a.sel.point.position : null,
      previousPosition: b ? b.sel.point.position : null,
      ctr: a ? a.ctr : null,
      previousCtr: b ? b.ctr : null,
      contributionPoints: arrondi2(a?.contribution ?? 0),
      previousContributionPoints: arrondi2(b?.contribution ?? 0),
      variationPoints: arrondi2((a?.contribution ?? 0) - (b?.contribution ?? 0)),
      inBoth: a !== undefined && b !== undefined,
      notMeasuredNow: unmeasuredNow.has(id),
      notMeasuredBefore: unmeasuredBefore.has(id),
      week: a ? a.sel.point.weekStart : null,
      previousWeek: b ? b.sel.point.weekStart : null,
    });
  }
  return {
    value: now.value,
    previous: before.value,
    variationPoints: now.value !== null && before.value !== null ? Math.round((now.value - before.value) * 10) / 10 : null,
    week: win.endWeek,
    previousWeek,
    checkedKeywords: now.total,
    previousCheckedKeywords: before.total,
    excludedKeywords: all.length - sel.length,
    previousExcludedKeywords: unmeasuredBefore.size,
    keywordsWithoutVolume: sel.filter((s) => s.volume === null).length,
    rows,
  };
}
