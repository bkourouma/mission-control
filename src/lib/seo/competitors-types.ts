/**
 * Types et constantes de l'écran Concurrents (F12). Côté serveur ET navigateur : aucun import de Prisma ni de Node.
 * Contrat entre la logique (`competitors-*.ts`), les routes d'API (`/api/seo/[siteId]/concurrents/**`) et les écrans
 * (`src/components/seo/concurrents/**`). Vocabulaire commun : `rank-types.ts`.
 *
 * Tout ce qui sort des fonctions de chargement est sérialisable en JSON (dates en texte ISO, pas de Date ni de Map).
 */
import type { IsoDay, KeywordGapCategory, KeywordIntent, PositionBucketId, RankDevice, SerpFeature, SpendStatus, VariationWindow } from "./rank-types";

// ─────────────────────────────────────────────────────────────
// Constantes
// ─────────────────────────────────────────────────────────────

/** Écart de mots-clés : 6 domaines au plus, le site compris (site + 5 concurrents) — décision de l'utilisateur (spec F12 : 5). */
export const MAX_GAP_DOMAINS = 6;
/** Nombre de mots-clés classés demandés à Labs PAR domaine pour l'écart (un appel par domaine, coût proportionnel) ; défaut 500. */
export const GAP_LIMITS = [200, 500, 1000] as const;
export const DEFAULT_GAP_LIMIT = 500;
/** Mots-clés demandés à Labs (ranked_keywords) pour la vue d'un domaine, triés par trafic estimé décroissant. */
export const DOMAIN_VIEW_KEYWORD_LIMIT = 100;
/** Fenêtres de la comparaison dans le temps, en semaines (défaut 12). */
export const COMPARISON_WEEKS_OPTIONS = [8, 12, 26, 52] as const;
export const DEFAULT_COMPARISON_WEEKS = 12;
/** Fenêtre par défaut des variations et de la découverte (jours). */
export const DEFAULT_VARIATION_WINDOW: VariationWindow = 30;

// ─────────────────────────────────────────────────────────────
// Contexte de l'écran
// ─────────────────────────────────────────────────────────────

export interface CompetitorRef {
  id: string;
  /** Domaine normalisé (minuscules, sans « www. »). */
  domain: string;
  name: string | null;
}

export interface CompetitorsSiteInfo {
  id: string;
  name: string;
  /** Domaine normalisé du site. */
  domain: string;
  country: string;
  /** Langue DataForSEO sur 2 lettres. */
  languageCode: string;
  /** Code de lieu DataForSEO du pays du site ; null = pays non pris en charge (les appels Labs sont alors impossibles). */
  locationCode: number | null;
}

export interface CompetitorsContext {
  site: CompetitorsSiteInfo;
  /** Concurrents suivis (SiteCompetitor), tri alphabétique. */
  competitors: CompetitorRef[];
  /** Appareil effectivement utilisé : celui demandé s'il a des relevés, sinon l'autre, sinon « mobile ». */
  device: RankDevice;
  /** Appareils qui ont au moins un relevé. */
  devicesWithData: RankDevice[];
  /** Semaine (lundi) du dernier relevé de l'appareil retenu ; null si aucun relevé. */
  latestWeek: IsoDay | null;
  /** Mots-clés relevés la dernière semaine (appareil retenu). */
  keywordCount: number;
  /** Mots-clés suivis du site (statut TRACKED), qu'ils aient déjà un relevé ou non. */
  trackedKeywords: number;
  /** Site archivé : plus aucune collecte. */
  archived: boolean;
  /** Mots-clés de la dernière semaine sans mesure (non comptés dans `keywordCount`). Absent = aucun. */
  excludedCount?: number;
}

// ─────────────────────────────────────────────────────────────
// Comparaison (relevés SeoRankCheck, aucun coût)
// ─────────────────────────────────────────────────────────────

/** Indicateurs d'un domaine sur les relevés d'une semaine (un seul appareil). */
export interface DomainMetrics {
  /** Part des clics possibles captée, en pourcentage 0..100 (position 1 seule ≈ 30 %), pondérée par le volume. */
  visibilityPct: number;
  /** Position moyenne des seuls mots-clés classés (`RANKED_AVERAGE_DEFINITION`) ; null si aucun n'est classé (`ranked === 0`). */
  averagePosition: number | null;
  /** Visites mensuelles estimées : somme des volumes × CTR de la position ; null si aucun volume n'est connu. */
  estimatedTraffic: number | null;
  top3: number;
  top10: number;
  /** Mots-clés où le domaine est classé dans le top 100. */
  ranked: number;
  /** Mots-clés relevés cette semaine-là. */
  keywords: number;
}

export interface ComparisonRow {
  domain: string;
  name: string | null;
  isSite: boolean;
  /** Dernière semaine et semaine précédente (null si pas de relevé). */
  current: DomainMetrics | null;
  previous: DomainMetrics | null;
  /**
   * Nombre de (mot-clé × élément de la page de résultats) occupés par le domaine. Pour le site : `SeoRankCheck.ownFeatures` ;
   * pour un concurrent : `SeoRankCheck.featureHolders`. null = inconnu (aucun relevé de la semaine n'a enregistré les occupants,
   * c'est-à-dire des relevés d'avant leur enregistrement) : à afficher « n/d », jamais 0.
   */
  occupiedFeatures: number | null;
}

export interface VisibilityPoint {
  week: IsoDay;
  /** Visibilité en %, null si le domaine n'a aucune donnée cette semaine-là. */
  value: number | null;
}

export interface VisibilitySeries {
  domain: string;
  isSite: boolean;
  points: VisibilityPoint[];
}

/** Un élément de la page de résultats, côté site : sur combien de mots-clés présent, et combien occupés par le site. */
export interface SerpFeatureStat {
  feature: SerpFeature;
  present: number;
  owned: number;
}

/** Un élément de la page de résultats avec, quand c'est connu, le nombre de concurrents suivis qui l'occupent. */
export interface SerpFeatureRow extends SerpFeatureStat {
  /** Concurrents suivis occupant l'élément sur au moins un mot-clé de la semaine ; null = occupants non enregistrés (relevés anciens). */
  competitors: number | null;
}

export interface ComparisonReport {
  device: RankDevice;
  /** Semaines (lundis) affichées par la courbe, ordre croissant. */
  weeks: IsoDay[];
  latestWeek: IsoDay | null;
  previousWeek: IsoDay | null;
  /** Mots-clés relevés la dernière semaine. */
  keywordCount: number;
  /** Mots-clés de la dernière semaine exclus (absence du site non établie). Absent = aucun. */
  excludedCount?: number;
  /** Vrai si au moins un mot-clé a un volume connu (sinon tous pèsent 1 : indicateurs non pondérés). */
  volumeWeighted: boolean;
  keywordsWithVolume: number;
  /** Site en premier, puis les concurrents suivis. */
  rows: ComparisonRow[];
  series: VisibilitySeries[];
  /** Éléments de la page de résultats vus sur la dernière semaine, pour le site. */
  serpFeatures: SerpFeatureRow[];
}

// ─────────────────────────────────────────────────────────────
// Découverte (relevés SeoRankCheck, aucun coût)
// ─────────────────────────────────────────────────────────────

export interface DiscoveryRow {
  domain: string;
  /** Déjà dans les concurrents suivis. */
  tracked: boolean;
  /** Plateforme généraliste (réseau social, encyclopédie, marketplace…), masquée par défaut. */
  generic: boolean;
  /** Mots-clés suivis où le domaine est dans le top 3 / 10 / 20 la dernière semaine. */
  top3: number;
  top10: number;
  top20: number;
  /** Mots-clés où il est dans le top 100 ; null si les relevés de la semaine sont réduits au top 20. */
  top100: number | null;
  /** Visibilité (%) calculée sur la profondeur commune (`DiscoveryReport.depth`). */
  visibilityPct: number;
  /** Visibilité à la semaine de référence, même profondeur ; null si pas de semaine de référence. */
  previousVisibilityPct: number | null;
  /** Variation de visibilité en points (visibilityPct − previousVisibilityPct) ; null si pas de référence. */
  deltaPct: number | null;
  /** Position moyenne sur les mots-clés où le domaine est classé (dans la profondeur) ; null si aucun. */
  averagePosition: number | null;
}

export interface DiscoveryReport {
  device: RankDevice;
  latestWeek: IsoDay | null;
  /** Semaine de comparaison (la plus proche de `windowDays` jours avant la dernière) ; null si aucune. */
  referenceWeek: IsoDay | null;
  windowDays: VariationWindow;
  /** Profondeur commune aux deux semaines : 100 (relevés complets) ou 20 (relevés réduits par la rétention). */
  depth: 20 | 100;
  keywordCount: number;
  /** Mots-clés de la dernière semaine sans mesure (non comptés dans `keywordCount`). Absent = aucun. */
  excludedCount?: number;
  /** Domaines les plus présents (visibilité décroissante), site exclu, 50 au plus. */
  mostPresent: DiscoveryRow[];
  /** Présents dans la profondeur commune cette semaine mais pas à la semaine de référence, 50 au plus. */
  newcomers: DiscoveryRow[];
  /** Plus fortes hausses de visibilité (deltaPct > 0), 50 au plus. */
  risers: DiscoveryRow[];
  /** Domaines généralistes masqués (0 si `showGeneric`). */
  hiddenGeneric: number;
  trackedCount: number;
  maxTracked: number;
}

// ─────────────────────────────────────────────────────────────
// Variations d'un domaine (relevés SeoRankCheck, aucun coût)
// ─────────────────────────────────────────────────────────────

export const VARIATION_KINDS = ["gained", "lost", "up", "down", "same"] as const;
export type VariationKind = (typeof VARIATION_KINDS)[number];
export const VARIATION_KIND_LABELS: Record<VariationKind, string> = {
  gained: "Gagnés",
  lost: "Perdus",
  up: "En hausse",
  down: "En baisse",
  same: "Stables",
};

export interface VariationRow {
  keywordId: string;
  query: string;
  volume: number | null;
  /** Position du domaine à la semaine de référence / la dernière semaine ; null = non classé (dans la profondeur). */
  before: number | null;
  after: number | null;
  /** Positions gagnées (+) ou perdues (−) ; null pour gagné/perdu. */
  change: number | null;
  kind: VariationKind;
  /** URL du domaine classé la dernière semaine (top 10 seulement pour un concurrent) ; null si inconnue. */
  url: string | null;
}

export interface VariationsReport {
  domain: string;
  isSite: boolean;
  device: RankDevice;
  latestWeek: IsoDay | null;
  referenceWeek: IsoDay | null;
  windowDays: VariationWindow;
  /** 100, ou 20 quand la semaine de référence est réduite au top 20 et que le domaine n'y était pas suivi. */
  depth: 20 | 100;
  counts: Record<VariationKind, number>;
  /** Mots-clés présents aux deux semaines. */
  comparedKeywords: number;
  /** Mots-clés non mesurés à l'une des deux dates au moins, exclus de la comparaison. Absent = aucun. */
  excludedCount?: number;
  rows: VariationRow[];
}

// ─────────────────────────────────────────────────────────────
// Labs (DataForSEO, payant, à la demande, cache 30 jours)
// ─────────────────────────────────────────────────────────────

/**
 * Enveloppe commune des deux appels Labs (GET = lecture du cache + estimation, jamais d'appel facturé ;
 * POST = lance l'appel s'il n'y a pas de cache valide, ou si `actualiser`).
 *
 * `status` :
 *  - `ready`                 : `data` est valide (moins de 30 jours) ;
 *  - `needs_call`            : pas de cache valide (`data` = ancien cache périmé, ou null) ; l'appel est possible ;
 *  - `not_configured`        : identifiants DataForSEO absents ; `data` = cache éventuel ;
 *  - `cap_reached`           : plafond mensuel atteint ou estimation supérieure au reste ; `data` = cache éventuel ;
 *  - `unsupported_location`  : pays du site sans code de lieu DataForSEO connu, ou langue du site non couverte par Labs
 *                              pour ce pays (le message nomme le paramètre en cause ; aucun appel, aucune estimation).
 */
export type LabsStatus = "ready" | "needs_call" | "not_configured" | "cap_reached" | "unsupported_location";

export interface LabsCostPart {
  label: string;
  usd: number;
}

export interface LabsEnvelope<T> {
  status: LabsStatus;
  data: T | null;
  /** `data` a moins de 30 jours. */
  fresh: boolean;
  /** Date de collecte des données (ISO) ; null si aucune. */
  collectedAt: string | null;
  /** Fin de validité du cache (collectedAt + 30 jours) ; null si aucune donnée. */
  expiresAt: string | null;
  /** Coût estimé, en dollars, de l'appel nécessaire (appels manquants ou périmés) : à afficher AVANT de lancer. Quand tout est en cache valide (`ready`), coût d'un rappel complet (bouton « Actualiser »). 0 seulement si le lieu n'est pas pris en charge. */
  estimateUsd: number;
  estimateParts: LabsCostPart[];
  /** Coût réellement facturé par l'appel qui vient d'être fait (POST) ; null pour un GET ou un POST servi par le cache. */
  chargedUsd: number | null;
  spend: SpendStatus;
  /** Phrase française à afficher pour les états non `ready` (cause et action) ; null sinon. */
  message: string | null;
}

// Vue d'un domaine ------------------------------------------------

export interface DomainBucketStat {
  id: PositionBucketId;
  label: string;
  count: number;
}

export interface DomainIntentStat {
  /** `unknown` = intention non fournie. */
  intent: KeywordIntent | "unknown";
  label: string;
  keywords: number;
  /** Part des mots-clés analysés (0..1). */
  share: number;
  /** Trafic estimé de ces mots-clés. */
  traffic: number;
}

export interface DomainPageStat {
  url: string;
  keywords: number;
  traffic: number;
  bestPosition: number | null;
}

export interface DomainKeywordStat {
  keyword: string;
  position: number | null;
  volume: number | null;
  traffic: number | null;
  url: string | null;
  intent: KeywordIntent | null;
}

export interface DomainViewData {
  domain: string;
  /** Nombre de mots-clés organiques (domain_rank_overview). */
  organicKeywords: number | null;
  /** Trafic organique estimé (visites mensuelles). */
  estimatedTraffic: number | null;
  /** Valeur du trafic : ce que coûterait ce trafic en publicité, en dollars. */
  trafficValueUsd: number | null;
  /** Répartition des positions (1-3, 4-10, 11-20, 21-50, 51-100), toujours les cinq tranches. */
  buckets: DomainBucketStat[];
  /** Mots-clés par intention, calculés sur l'échantillon `analyzedKeywords`. */
  intents: DomainIntentStat[];
  /** Nombre de mots-clés (les plus forts en trafic) sur lesquels reposent intentions et pages. */
  analyzedKeywords: number;
  /** Total de mots-clés classés selon Labs (total_count), si connu. */
  keywordTotal: number | null;
  /** Pages les plus fortes (trafic estimé décroissant), 20 au plus. */
  topPages: DomainPageStat[];
  /** Meilleurs mots-clés (trafic décroissant), 50 au plus. */
  topKeywords: DomainKeywordStat[];
}

export type DomainViewEnvelope = LabsEnvelope<DomainViewData>;

// Écart de mots-clés ---------------------------------------------

export interface GapRow {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
  /** Position par domaine (clé = domaine normalisé, site compris) ; null = non classé. */
  positions: Record<string, number | null>;
  /** Catégories (non exclusives) du mot-clé ; vide si aucune ne s'applique. */
  categories: KeywordGapCategory[];
}

/** Couverture d'un domaine dans l'écart Labs : mots-clés classés reçus et total connu de Labs. */
export interface GapDomainCoverage {
  domain: string;
  /** Mots-clés classés reçus pour ce domaine (au plus la limite demandée). */
  returned: number;
  /** total_count de Labs pour ce domaine ; null si inconnu. */
  total: number | null;
  /** Vrai si Labs connaît plus de mots-clés que ceux reçus : une case « non classé » peut cacher une position au-delà. */
  truncated: boolean;
}

export interface GapData {
  /** Domaine du site (première colonne), puis les concurrents comparés dans l'ordre demandé. */
  site: string;
  competitors: string[];
  /** Nombre de mots-clés demandés à Labs (limite), PAR domaine ; pour l'écart sur les relevés : mots-clés relevés. */
  limit: number;
  /** Lignes conservées (mots-clés où au moins un domaine est classé) et total connu (null si non pertinent). */
  returned: number;
  total: number | null;
  /** Nombre de lignes par catégorie. */
  counts: Record<KeywordGapCategory, number>;
  rows: GapRow[];
  /**
   * Origine des positions : « labs » = mots-clés classés de chaque domaine (DataForSEO Labs, payant) ;
   * « releves » = pages de résultats déjà relevées pour les mots-clés suivis (gratuit). Absent = « labs ».
   */
  source?: "labs" | "releves";
  /** Écart Labs : couverture de chaque domaine (site en premier). */
  coverage?: GapDomainCoverage[];
}

export type GapEnvelope = LabsEnvelope<GapData>;

/**
 * Écart GRATUIT calculé sur les relevés de positions (SeoRankCheck) de la dernière semaine : seulement les mots-clés
 * suivis du site, positions lues dans les pages de résultats déjà relevées. Repli annoncé comme tel à l'écran.
 */
export interface SerpGapReport {
  device: RankDevice;
  /** Semaine (lundi) des relevés utilisés ; null si aucun relevé. */
  latestWeek: IsoDay | null;
  /** Profondeur commune des relevés (100, ou 20 si la rétention les a réduits) : au-delà, « non classé ». */
  depth: 20 | 100;
  /** Mots-clés relevés cette semaine-là. */
  keywordCount: number;
  /** null si aucun relevé. */
  data: GapData | null;
  /** Phrase à afficher quand `data` est null ; null sinon. */
  message: string | null;
}

/**
 * Valeur de `SeoLabsCache.kind` des mots-clés classés lus pour l'écart (un domaine par ligne, triés par volume, résultats
 * naturels seulement). Distincte de « ranked_keywords » (vue d'un domaine, triée par trafic, toutes positions).
 */
export const GAP_RANKED_CACHE_KIND = "gap_ranked_keywords";

/** Corps de POST et paramètres de GET de la route de l'écart (`concurrents` = domaines des concurrents, 1 à `MAX_GAP_DOMAINS - 1`). */
export interface GapRequest {
  concurrents: string[];
  limite: number;
  actualiser?: boolean;
}

/** Corps de POST de la route de la vue d'un domaine. */
export interface DomainViewRequest {
  domaine: string;
  actualiser?: boolean;
}

/** Définitions des six catégories, pour l'aide de l'écran (spec F12). */
export const GAP_CATEGORY_HELP: Record<KeywordGapCategory, string> = {
  shared: "Mots-clés sur lesquels le site et tous les concurrents comparés sont classés.",
  missing: "Tous les concurrents sont classés, pas le site : les trous à combler en priorité.",
  weak: "Le site est classé, mais derrière tous les concurrents (tous classés devant lui).",
  strong: "Le site est classé et devant tous les concurrents (au moins un concurrent est classé).",
  untapped: "Au moins un concurrent est classé, pas le site : des occasions à saisir.",
  unique: "Seul le site est classé : son avantage propre.",
};
