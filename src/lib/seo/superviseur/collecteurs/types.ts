import type { RecommendationCandidate, RecommendationKind, RecommendationSource } from "../types";

/**
 * Contrat commun des collecteurs du superviseur. Un collecteur LIT des données déjà en base (aucun appel réseau, aucun service payant,
 * aucune IA) et les transforme en candidates à déposer dans la boîte de réception. Il n'écrit jamais dans la base : le passage s'en charge.
 */

/** Le site inspecté (ligne `Site`, champs utiles aux collecteurs). */
export interface CollectSite {
  id: string;
  name: string;
  domain: string;
  /** UUID Umami du site, nul sans Umami. `ClaudeRun.siteId` (rapports de l'Agent SEO) porte cet UUID, ou `id` quand le site n'a pas d'Umami (`umamiWebsiteId ?? id`). */
  umamiWebsiteId: string | null;
  /** Le site a une connexion WordPress (`SeoWordPressConnection`) : les contenus à créer ou réécrire deviennent des brouillons WordPress. */
  hasWordPress: boolean;
}

export interface CollectContext {
  site: CollectSite;
  now: Date;
  /**
   * Début du dernier passage terminé sans erreur : seules les données modifiées APRÈS cette date sont à retraiter.
   * `null` (premier passage, passage à la demande, passage précédent en erreur) : tout retraiter.
   */
  since: Date | null;
}

export interface CollectResult {
  source: RecommendationSource;
  /**
   * Vrai : les données de cette source n'ont pas changé depuis `since`, rien n'a été relu. `candidates` est alors vide et le passage
   * ne touche ni aux recommandations existantes de cette source ni à leur résolution.
   */
  unchanged: boolean;
  /**
   * Toutes les situations actuellement observées pour cette source, SANS plafond : le plafond de nouvelles recommandations est appliqué
   * par le passage, et la résolution automatique s'appuie sur cette liste complète. Triées de la plus utile à la moins utile
   * (priorité décroissante) : le passage garde les premières quand le plafond est atteint.
   */
  candidates: RecommendationCandidate[];
}

export type Collector = (ctx: CollectContext) => Promise<CollectResult>;

/** Résultat « rien à relire » d'une source dont les données n'ont pas changé. */
export const unchangedResult = (source: RecommendationSource): CollectResult => ({ source, unchanged: true, candidates: [] });

/** Vrai si une donnée datée de `at` est à retraiter (`since` nul : toujours). */
export const changedSince = (at: Date | null | undefined, since: Date | null): boolean => since === null || (at !== null && at !== undefined && at > since);

/**
 * Type d'action d'un contenu à créer ou à réécrire : brouillon WordPress si le site en a un, sinon modification du site (CODE).
 */
export const contentKind = (site: Pick<CollectSite, "hasWordPress">): RecommendationKind => (site.hasWordPress ? "WORDPRESS_DRAFT" : "CODE");
