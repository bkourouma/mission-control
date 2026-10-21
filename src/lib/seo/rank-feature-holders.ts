import { hostMatchesDomain, normalizeDomain } from "@/lib/dataforseo/domain";
import { SERP_FEATURES, type FeatureHolders, type SerpFeature } from "@/lib/seo/rank-types";

/**
 * Occupants des éléments de la page de résultats (SeoRankCheck.featureHolders) : fonctions pures, sans base ni réseau.
 *
 * Distinction à respecter partout où l'on affiche un occupant :
 * - relevé ANCIEN : `featureHolders` vaut `{}` alors que `features` n'est pas vide -> l'occupant n'a jamais été enregistré
 *   (donnée ABSENTE : afficher « n/d », jamais « aucun occupant ») ;
 * - relevé NOUVEAU : `featureHolders` n'est pas vide -> un élément présent dans `features` sans entrée dans `featureHolders`
 *   est un occupant NON IDENTIFIÉ par le fournisseur (afficher « occupant non identifié ») ;
 * - relevé sans aucun élément (`features` vide) : rien à occuper, la donnée est connue.
 * Limite assumée : un relevé récent dont AUCUN élément n'a de domaine est indiscernable d'un relevé ancien (`{}` des deux côtés) ;
 * il est traité comme « donnée absente », ce qui est le choix prudent.
 */

export type { FeatureHolders } from "@/lib/seo/rank-types";

/** Ce que les fonctions ont besoin de savoir d'un relevé. */
export interface HoldersCheck {
  /** Sert à compter des mots-clés distincts (plusieurs relevés d'un même mot-clé comptent pour un). Défaut : un relevé = un mot-clé. */
  keywordId?: string;
  features: readonly SerpFeature[];
  featureHolders: FeatureHolders;
}

/** Un domaine et le nombre de mots-clés où il occupe l'élément. */
export interface HolderCount {
  domain: string;
  keywords: number;
}

type HoldersView = Pick<HoldersCheck, "features" | "featureHolders">;

/** Domaines occupant l'élément (ordre d'apparition) ; liste vide si inconnu. */
export function holdersOf(holders: FeatureHolders, feature: SerpFeature): string[] {
  return [...(holders[feature] ?? [])];
}

/** Éléments occupés par ce domaine ou l'un de ses sous-domaines, dans l'ordre de SERP_FEATURES. */
export function featuresOccupiedBy(holders: FeatureHolders, domain: string): SerpFeature[] {
  if (!normalizeDomain(domain)) return [];
  return SERP_FEATURES.filter((feature) => (holders[feature] ?? []).some((d) => hostMatchesDomain(d, domain)));
}

/** Les occupants de ce relevé sont-ils connus ? Faux pour un relevé ancien (voir l'en-tête du fichier). */
export function holdersKnown(check: HoldersView): boolean {
  return check.features.length === 0 || Object.keys(check.featureHolders).length > 0;
}

/** Éléments présents sans occupant identifié, pour un relevé dont les occupants sont connus ; vide sinon. */
export function unidentifiedFeatures(check: HoldersView): SerpFeature[] {
  if (!holdersKnown(check)) return [];
  return check.features.filter((f) => (check.featureHolders[f] ?? []).length === 0);
}

/**
 * Domaines les plus fréquents sur un élément, avec le nombre de mots-clés où ils l'occupent (tri : mots-clés décroissants, puis
 * domaine). Les relevés dont les occupants sont inconnus sont ignorés. `limit` <= 0 -> liste vide.
 */
export function topHoldersByFeature(checks: readonly HoldersCheck[], feature: SerpFeature, limit: number): HolderCount[] {
  if (!(limit > 0)) return [];
  const keywordsByDomain = new Map<string, Set<string>>();
  checks.forEach((check, index) => {
    if (!holdersKnown(check)) return;
    const key = check.keywordId ?? `#${index}`;
    for (const domain of new Set((check.featureHolders[feature] ?? []).map(normalizeDomain).filter(Boolean))) {
      const set = keywordsByDomain.get(domain) ?? new Set<string>();
      set.add(key);
      keywordsByDomain.set(domain, set);
    }
  });
  return [...keywordsByDomain.entries()]
    .map(([domain, set]) => ({ domain, keywords: set.size }))
    .sort((a, b) => b.keywords - a.keywords || (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0))
    .slice(0, Math.floor(limit));
}

/**
 * Σ sur les relevés (dont les occupants sont connus) du nombre d'éléments distincts occupés par ce domaine.
 * Null si AUCUN relevé n'a ses occupants connus (donnée absente : ne pas afficher 0).
 */
export function occupiedFeatureTotal(checks: readonly HoldersView[], domain: string): number | null {
  let known = 0;
  let total = 0;
  for (const check of checks) {
    if (!holdersKnown(check) || check.features.length === 0) continue;
    known++;
    total += featuresOccupiedBy(check.featureHolders, domain).length;
  }
  return known === 0 ? null : total;
}

/** Nombre de domaines (parmi `domains`) occupant l'élément dans au moins un relevé aux occupants connus ; null si aucun relevé connu. */
export function competitorsHoldingFeature(checks: readonly HoldersView[], feature: SerpFeature, domains: readonly string[]): number | null {
  const known = checks.filter((c) => holdersKnown(c) && c.features.length > 0);
  if (known.length === 0) return null;
  return domains.filter((domain) => known.some((c) => (c.featureHolders[feature] ?? []).some((d) => hostMatchesDomain(d, domain)))).length;
}
