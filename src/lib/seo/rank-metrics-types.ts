/**
 * Contrat des écrans Positions (F4) : types des réglages, du jeu de données lu en base et des vues calculées.
 * PUR : aucun import de Prisma ni de Node, utilisable côté serveur ET navigateur (les vues traversent la frontière
 * serveur → client : tout y est sérialisable, dates en texte AAAA-MM-JJ, aucun objet Date, aucune fonction).
 *
 * Qui fait quoi :
 * - `rank-ctr.ts`, `rank-metrics.ts` (calculs purs) et `rank-queries.ts` (lectures) IMPLÉMENTENT ce contrat ;
 * - les pages `src/app/seo/[siteId]/positions/**` appellent `loadRankContext` puis `loadRankDataset`, puis un
 *   constructeur de vue (`buildLandscapeView`, `buildOverviewView`, `buildPagesView`, `buildCannibalizationView`,
 *   `buildSerpFeaturesView`) et passent la vue aux composants.
 *
 * Conventions de lecture des positions :
 * - une « position » est un entier 1..100 ; `null` = non classé dans le top 100, affiché « Hors top 100 » (`NOT_RANKED_LABEL`), et
 *   EXCLU des moyennes affichées (voir `rank-metrics-average.ts`) ;
 * - « variation » / « gain » en places : POSITIF = le site monte (previousPosition − position) ;
 * - l'unité d'un relevé est la semaine (`weekStart` = lundi) : une « période » est un ensemble de semaines.
 */
import type { FeatureHolders, KeywordIntent, IsoDay, OwnUrlEntry, PositionBucketId, RankCheckStatus, RankConfirmStatus, RankDevice, SerpFeature, SiteRankSummary } from "@/lib/seo/rank-types";
import type { PeriodState } from "@/lib/seo/period";
import type { ResolvedPeriod } from "@/lib/seo/types";

// ─────────────────────────────────────────────────────────────
// Réglages communs (adresse de la page)
// ─────────────────────────────────────────────────────────────

/** Paramètres d'adresse des réglages communs. `periode` et `comparer` sont ceux du PeriodPicker du kit. */
export const RANK_PARAMS = { device: "appareil", location: "lieu", tags: "etiquettes" } as const;

/** Valeurs d'adresse de l'appareil (`?appareil=mobile|ordinateur`). */
export const RANK_DEVICE_PARAM_VALUES: Record<RankDevice, string> = { desktop: "ordinateur", mobile: "mobile" };

/** Réglages tels qu'écrits dans l'adresse (rien n'est résolu : `null` = « par défaut »). */
export interface RankSettingsInput {
  device: RankDevice | null;
  locationCode: number | null;
  period: PeriodState;
  /** Étiquettes en minuscules, sans doublon. */
  tags: string[];
}

/** Réglages résolus par `loadRankContext` (appareil et lieu toujours connus). */
export interface RankSettings {
  device: RankDevice;
  locationCode: number;
  /** Période résolue en dates (jour courant, sans retard) ; `previous` = null si comparaison absente ou « Tout ». */
  period: ResolvedPeriod;
  /** Étiquettes retenues : un mot-clé est gardé s'il porte AU MOINS UNE de ces étiquettes (liste vide = tous). */
  tags: string[];
}

// ─────────────────────────────────────────────────────────────
// Contexte d'un écran (états vides, options des réglages)
// ─────────────────────────────────────────────────────────────

/** Écran à afficher à la place des chiffres. `null` = afficher les chiffres. */
export type RankEmptyKind =
  | "no-keywords" // aucun mot-clé suivi (statut TRACKED)
  | "not-configured" // des mots-clés mais pas d'identifiants DataForSEO et aucun relevé
  | "cap-reached" // plafond mensuel atteint et aucun relevé
  | "first-check-pending" // des mots-clés, relevés possibles, mais aucun relevé encore
  | "no-data-for-settings"; // des relevés existent, mais pas pour cet appareil / ce lieu / ces étiquettes / cette période

/**
 * Bandeaux à afficher AU-DESSUS des chiffres (en plus des chiffres). `stale-data` : le dernier relevé de la série affichée (appareil +
 * lieu) a plus de `STALE_AFTER_DAYS` jours (voir `rank-metrics-freshness.ts`).
 */
export type RankBanner = "cap-reached" | "not-configured" | "archived" | "stale-data";

/** Fraîcheur du dernier relevé d'un appareil, au lieu choisi. */
export interface RankDeviceFreshness {
  /** Date réelle du dernier relevé (ISO complet, `SeoRankCheck.checkedAt`) ; null = aucun relevé. */
  latestCheckedAt: string | null;
  /** Âge en jours entiers à `RankContext.asOf` ; null = aucun relevé. */
  ageDays: number | null;
}

/** Fraîcheur de la série AFFICHÉE (appareil et lieu des réglages) et de l'autre appareil. */
export interface RankSeriesFreshness {
  /** Appareil de la série affichée (celui des réglages). */
  device: RankDevice;
  /** Dernier relevé de la série affichée (même objet que `byDevice[device]`, mis à plat). */
  latestCheckedAt: string | null;
  ageDays: number | null;
  /** Plus de `STALE_AFTER_DAYS` jours : afficher le bandeau d'alerte. */
  stale: boolean;
  byDevice: Record<RankDevice, RankDeviceFreshness>;
}

export interface RankLocationOption {
  code: number;
  /** Libellé lisible : « Côte d'Ivoire », ou « Lieu inconnu (historique) » pour le code 0. */
  label: string;
}

/** Ce que la barre de réglages propose, d'après les données de CE site. */
export interface RankSettingsOptions {
  /** Appareils proposés (toujours « mobile » et « ordinateur » ; ceux sans relevé sont signalés par `devicesWithData`). */
  devices: RankDevice[];
  devicesWithData: RankDevice[];
  locations: RankLocationOption[];
  /** Étiquettes existantes sur les mots-clés suivis, triées. */
  tags: string[];
}

export interface RankSiteInfo {
  id: string;
  name: string;
  domain: string;
  /** Code pays ISO minuscule (« ci »). */
  country: string;
  /** Code langue DataForSEO (« fr »). */
  language: string;
  archived: boolean;
  /** Domaines des concurrents suivis (`SiteCompetitor`), normalisés (sans « www. »), dans l'ordre de saisie. */
  competitors: { domain: string; name: string | null }[];
  /** Nom du lieu du site, sans article (« Côte d'Ivoire », « Pays du site » si inconnu) : colonne « Lieu » des mots-clés sans lieu propre. */
  placeName?: string;
}

/** Compteur de dépense DataForSEO (mêmes champs que `SpendStatus` du contrat de base). */
export interface RankSpend {
  month: string;
  spentUsd: number;
  capUsd: number;
  remainingUsd: number;
  paused: boolean;
  configured: boolean;
}

export interface RankContext {
  site: RankSiteInfo;
  settings: RankSettings;
  options: RankSettingsOptions;
  spend: RankSpend;
  /** Mots-clés au statut TRACKED du site (tous lieux et étiquettes confondus). */
  trackedKeywords: number;
  /** Dernière semaine (lundi) ayant un relevé pour ce site, tous appareils ; null si aucun. */
  latestWeekAny: IsoDay | null;
  /** Écran vide à afficher à la place des chiffres, ou null. */
  empty: RankEmptyKind | null;
  banners: RankBanner[];
  /** Instant de la lecture (ISO) : référence de tous les âges affichés (« il y a 3 j »). */
  asOf?: string;
  /** Fraîcheur du dernier relevé, par appareil, au lieu choisi (tous mots-clés confondus). Absent = inconnu. */
  freshness?: RankSeriesFreshness;
}

// ─────────────────────────────────────────────────────────────
// Jeu de données (lecture en base, sans le gros JSON `results`)
// ─────────────────────────────────────────────────────────────

/** Un mot-clé SUIVI (TRACKED) retenu par les réglages (lieu et étiquettes). */
export interface RankKeyword {
  id: string;
  query: string;
  /** Étiquettes en minuscules. */
  tags: string[];
  /** Page cible prévue (SeoKeyword.page) ; null = « page à créer ». */
  targetPage: string | null;
  /** Lieu et langue EFFECTIFS (lieu du mot-clé, sinon celui du site). */
  locationCode: number;
  languageCode: string;
  /** manual | csv | gsc | agent | serper */
  source: string;
  /** Libellé du lieu PROPRE du mot-clé (« Abidjan, Côte d'Ivoire ») ; null ou absent = lieu du site. */
  place?: string | null;
}

/** Un relevé hebdomadaire d'un mot-clé (appareil et lieu des réglages). Jamais `results`. */
export interface RankPoint {
  keywordId: string;
  weekStart: IsoDay;
  position: number | null;
  url: string | null;
  /** Date RÉELLE du relevé (ISO complet, `SeoRankCheck.checkedAt`) ; `weekStart` n'est que le lundi de sa semaine. Absent = inconnue. */
  checkedAt?: string | null;
  features: SerpFeature[];
  ownFeatures: SerpFeature[];
  /**
   * Domaines occupant chaque élément (SeoRankCheck.featureHolders). Absent ou vide = relevé d'avant l'enregistrement des occupants
   * (si `features` n'est pas vide) : voir `holdersKnown` dans rank-feature-holders.ts.
   */
  featureHolders?: FeatureHolders;
  /** URLs propres du domaine classées dans la même SERP (`[[rang, url], …]`, issu de `SeoRankCheck.ownUrls`). Absent = vide. */
  ownUrls?: OwnUrlEntry[];
  /** Statut de collecte du relevé (« OK » | « ERREUR » | « SUSPECT »). Absent = « OK » (rétrocompatibilité). */
  status?: RankCheckStatus;
  /** État de confirmation automatique (`:cf`) du relevé. Absent = « NONE ». */
  confirmStatus?: RankConfirmStatus;
  /** Lecture du relevé (`measureCheck`). « unknown » = absence non établie. Absent = établie. */
  measure?: "ranked" | "absent" | "unknown";
  /** Relevé faible (`isWeakCheck`) : sans rang, il n'entre dans aucun calcul. */
  weak?: boolean;
  /** Dernier rang réellement lu dans la page de résultats ; null ou absent = inconnu. */
  depthRead?: number | null;
}

/** Métriques d'un mot-clé (SeoKeywordMetric), champs inconnus = null. */
export interface RankKeywordMetric {
  volume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
}

/** Courbe de taux de clic utilisée par une vue (visibilité, trafic estimé, part de voix). */
export interface CtrCurveInfo {
  /** `calibrated` : calibrée sur les données Search Console du site ; `standard` : moyenne du marché (`rank-ctr.ts`). */
  source: "calibrated" | "standard";
  /** Appareil de la courbe calibrée (`all` = tous appareils) ; null pour la courbe standard. */
  device: "all" | "desktop" | "mobile" | null;
  /** Impressions Search Console de l'échantillon (hors requêtes de marque) ; 0 pour la courbe standard. */
  sampleImpressions: number;
  /** Date du calcul (ISO) ; null pour la courbe standard. */
  computedAt: string | null;
}

/** Courbe portée par le jeu de données : l'information affichée et ses 20 points (positions 1 à 20, fraction 0..1). */
export interface RankCtrCurve extends CtrCurveInfo {
  points: number[];
}

/**
 * D'où vient la « demande » (recherches mensuelles) des mots-clés relevés d'une vue : volume de recherche connu, impressions Google
 * de la requête exacte (Search Console, faute de volume), ou rien (le mot-clé ne compte pas dans le trafic estimé).
 */
export interface DemandCoverage {
  /** Mots-clés relevés pris en compte. */
  keywords: number;
  withVolume: number;
  fromImpressions: number;
  withoutDemand: number;
}

/**
 * Tout ce qu'il faut pour calculer les vues, pour UN site, UN appareil, UN lieu et un jeu d'étiquettes.
 * `points` couvre la période courante, la période précédente (si comparée) et au moins 98 jours avant la dernière
 * semaine (pour les variations 7/30/90 j) ; trié par semaine croissante puis par mot-clé.
 */
export interface RankDataset {
  site: RankSiteInfo;
  settings: RankSettings;
  keywords: RankKeyword[];
  points: RankPoint[];
  /** Clé = RankKeyword.id. Un mot-clé sans métrique est absent. */
  metrics: Record<string, RankKeywordMetric>;
  /** Semaines (lundis) ayant au moins un relevé dans `points`, croissant. */
  weeks: IsoDay[];
  /** Dernière semaine de `points` ; null si aucun relevé. */
  latestWeek: IsoDay | null;
  /** Instant de la lecture (ISO) : référence des âges. Absent = maintenant. */
  asOf?: string;
  /**
   * Relevés de l'AUTRE appareil (même lieu, mêmes mots-clés, même fenêtre de semaines) : sert à montrer l'écart « Desktop 4 · Mobile 1 ».
   * Jamais mélangés à `points`. Absent = non lus.
   */
  otherDevice?: { device: RankDevice; points: RankPoint[] };
  /** Courbe de taux de clic calibrée du site (voir `rank-ctr-calibration.ts`). Absente = courbe standard (`ctrAt`). */
  ctrCurve?: RankCtrCurve;
  /**
   * Demande mensuelle d'après les impressions Google (Search Console, requête exacte, 28 derniers jours ramenés au mois) des mots-clés
   * SANS volume connu. Clé = RankKeyword.id ; absent = aucune impression. Ne sert qu'au trafic estimé (jamais aux poids de visibilité).
   */
  demand?: Record<string, number>;
}

// ─────────────────────────────────────────────────────────────
// Indicateurs
// ─────────────────────────────────────────────────────────────

/** Les indicateurs d'une semaine (ou d'un instant). Un indicateur non calculable vaut null. */
export interface RankIndicators {
  /** Mots-clés relevés cette semaine (avec ou sans position). */
  checked: number;
  /** Visibilité en % (0-100, 1 décimale) : Σ(CTR de la position × poids) ÷ Σ poids, poids = volume (voir `rank-metrics.ts`). */
  visibilityPct: number | null;
  /**
   * Trafic estimé mensuel = Σ demande × CTR, demande = volume, à défaut impressions Google ramenées au mois (`RankDataset.demand`) ;
   * mots-clés sans aucune demande = 0. Entier.
   */
  estimatedTraffic: number | null;
  /**
   * ANCIENNE position moyenne « pénalisée » (non classé = 100), conservée pour les lecteurs hors Positions (rapports, tableau de bord).
   * Les écrans Positions et Concurrents n'affichent plus que `observedAveragePosition` (définition unique : voir `rank-metrics-average.ts`).
   */
  averagePosition: number | null;
  /**
   * Position moyenne des seuls mots-clés CLASSÉS (1 décimale ; null si aucun n'est classé) : la SEULE moyenne affichée. À accompagner de
   * « `ranked` classés sur `checked` ».
   */
  observedAveragePosition?: number | null;
  /** Nombre de mots-clés non classés (hors top 100). */
  unrankedCount?: number;
  /** Mots-clés relevés sans rang dont l'absence n'est pas établie : exclus de tous les chiffres ci-dessus. Absent = aucun. */
  excludedCount?: number;
  /**
   * Part de voix en % (0-100, 1 décimale) : part des clics estimés du site parmi lui et les concurrents suivis (voir
   * `rank-share-of-voice.ts`). `computeIndicators` la laisse à null : elle dépend des positions des concurrents, que seules
   * les vues renseignent (`rank-metrics.ts`). Null aussi quand aucun concurrent n'est suivi ou que personne n'est classé.
   */
  shareOfVoicePct: number | null;
  /** Mots-clés classés (position non nulle), en top 3, en top 10. */
  ranked: number;
  top3: number;
  top10: number;
}

/**
 * Position des concurrents suivis pour un relevé (un mot-clé, une semaine) : meilleur rang de chaque domaine dans `results`
 * (sous-domaines compris), null = absent. Clé = domaine concurrent normalisé. Seule dérivée de la colonne `results`.
 */
export interface CompetitorRanks {
  keywordId: string;
  weekStart: IsoDay;
  ranks: Record<string, number | null>;
  /**
   * `results` de ce relevé n'est pas vide. Une semaine dont AUCUN relevé n'a de résultats (relevés repris de l'ancien système, ou
   * anciens relevés sans résultats) n'a pas de données de concurrents : sa part de voix est inconnue (null), pas 100 %.
   */
  hasResults: boolean;
  /** Page de résultats tronquée à ce rang : un concurrent absent n'est alors pas mesuré. Absent = lecture complète. */
  depthRead?: number | null;
}

/** Un point de courbe : les indicateurs d'une semaine. */
export interface WeeklyIndicators extends RankIndicators {
  week: IsoDay;
}

export interface DistributionBucket {
  id: PositionBucketId;
  label: string;
  count: number;
}

export interface PositionDistribution {
  buckets: DistributionBucket[];
  /** Mots-clés relevés mais non classés dans le top 100. */
  unranked: number;
  /** Mots-clés relevés (Σ buckets + unranked). */
  checked: number;
}

// ─────────────────────────────────────────────────────────────
// Gains et pertes
// ─────────────────────────────────────────────────────────────

/**
 * Mouvement d'un mot-clé entre son relevé précédent et le dernier :
 * - entered : non classé (ou hors top 100) → classé ; left : classé → non classé ;
 * - up / down : classé des deux côtés, position meilleure / moins bonne ; same : identique ;
 * - new : premier relevé du mot-clé (pas de précédent) — jamais compté comme un gain.
 */
export type MoveKind = "entered" | "left" | "up" | "down" | "same" | "new";

export interface KeywordMove {
  keywordId: string;
  query: string;
  position: number | null;
  previousPosition: number | null;
  /** previousPosition − position quand les deux sont classés ; sinon null. Positif = le site monte. */
  places: number | null;
  kind: MoveKind;
  /**
   * Visites mensuelles gagnées (positif) ou perdues (négatif) = demande × (CTR(maintenant) − CTR(avant)), demande = volume, à défaut
   * impressions Google ; null si aucune demande n'est connue ou mot-clé `new`.
   */
  trafficImpact: number | null;
  volume: number | null;
  url: string | null;
  /** Semaine du dernier relevé et de celui d'avant. */
  week: IsoDay;
  previousWeek: IsoDay | null;
}

export type MovesSummary = Record<MoveKind, number>;

// ─────────────────────────────────────────────────────────────
// Fraîcheur et appareil d'une position
// ─────────────────────────────────────────────────────────────

/** Position du même mot-clé sur l'AUTRE appareil (dernier relevé de la même fenêtre), pour montrer l'écart « Desktop 4 · Mobile 1 ». */
export interface OtherDevicePosition {
  device: RankDevice;
  /** Faux = aucun relevé de cet appareil dans la fenêtre (afficher « pas relevé », pas « Hors top 100 »). */
  checked: boolean;
  /** null = hors top 100 (si `checked` et sans `positionNote`). */
  position: number | null;
  /** « À confirmer », « Non confirmé » ou « Non mesuré au-delà du rang N » ; absent = relevé sûr. */
  positionNote?: string;
  /** Date réelle de ce relevé (ISO) ; null si inconnue ou non relevé. */
  checkedAt: string | null;
}

/**
 * Fraîcheur des relevés affichés par une vue. Les âges sont calculés à `asOf` de la vue (jamais à l'heure du navigateur).
 * « Reporté » : le dernier relevé du mot-clé n'est pas celui de la semaine affichée (il vient d'une semaine précédente).
 */
export interface ViewFreshness {
  /** Relevé le plus récent et le plus ancien parmi les mots-clés affichés (ISO) ; null si aucun relevé daté. */
  newestCheckedAt: string | null;
  oldestCheckedAt: string | null;
  /** Âges (jours entiers) correspondants : le plus petit et le plus grand. */
  newestAgeDays: number | null;
  oldestAgeDays: number | null;
  /** Mots-clés affichés (avec relevé). */
  checked: number;
  /** Mots-clés dont le relevé est reporté d'une semaine précédente. */
  carried: number;
  /** Mots-clés dont le relevé a plus de `STALE_AFTER_DAYS` jours (« ancien »). */
  stale: number;
}

// ─────────────────────────────────────────────────────────────
// Variations 7 / 30 / 90 jours
// ─────────────────────────────────────────────────────────────

/** Comparaison de la dernière semaine avec la semaine la plus proche de (dernière semaine − N jours, tolérance 3 jours). */
export interface VariationSummary {
  days: 7 | 30 | 90;
  /** Semaine de référence trouvée ; null si aucune → tous les écarts sont null et les compteurs 0. */
  referenceWeek: IsoDay | null;
  /** Écart de visibilité en points de pourcentage (maintenant − avant). */
  visibilityPoints: number | null;
  /** Écart de trafic estimé (visites mensuelles). */
  trafficChange: number | null;
  /** Gain de places moyen : ancienne position moyenne − nouvelle (positif = le site monte). */
  averagePositionPlaces: number | null;
  /** Mots-clés qui montent / descendent / stables / entrés / sortis, sur ceux relevés aux DEUX semaines. */
  up: number;
  down: number;
  same: number;
  entered: number;
  left: number;
}

// ─────────────────────────────────────────────────────────────
// Vue « Paysage »
// ─────────────────────────────────────────────────────────────

export interface KpiSeries {
  /** Valeur à la fin de la période courante (dernière semaine de la période). */
  value: number | null;
  /** Valeur à la fin de la période précédente (dernière semaine de la période précédente) ; null si pas de comparaison ou pas de donnée. */
  previous: number | null;
  /** Une valeur par semaine de la période courante (semaines sans relevé omises). */
  sparkline: number[];
  /** Idem pour la période précédente. */
  previousSparkline: number[];
}

export interface BestKeyword {
  keywordId: string;
  query: string;
  position: number;
  places: number | null;
  volume: number | null;
  estimatedTraffic: number | null;
  url: string | null;
  /** Date réelle du relevé (ISO) et âge en jours à `asOf` de la vue ; null si inconnue. */
  checkedAt: string | null;
  ageDays: number | null;
  /** Le relevé vient d'une semaine précédente (reporté). */
  carried: boolean;
  /** Position de l'autre appareil. */
  otherDevice: OtherDevicePosition;
  /**
   * Moyenne Search Console sur 28 jours, TOUS pays et appareils : NON COMPARABLE au relevé (autre périmètre, autre période). À étiqueter
   * ainsi à l'écran (voir `GSC_POSITION_LABEL`).
   */
  gscPosition?: number | null;
  /** Clics Google Search Console sur les 28 derniers jours, si disponible. */
  gscClicks?: number | null;
  /**
   * Demande mensuelle d'après les impressions Google de la requête exacte (Search Console, 28 derniers jours ramenés au mois), utilisée
   * pour le trafic estimé parce que le volume de recherche est inconnu. Absent ou null = non utilisée (volume connu, ou aucune impression).
   */
  impressionDemand?: number | null;
}

/** Page d'arrivée : une URL du site qui se classe, d'après la dernière semaine. */
export interface LandingPage {
  url: string;
  keywords: number;
  averagePosition: number;
  estimatedTraffic: number | null;
  top3: number;
  /** Meilleur mot-clé de la page (position la plus haute, puis volume). */
  bestKeyword: { query: string; position: number };
  /** Mots-clés qui visent cette page (page cible) mais dont une autre page est classée. */
  mismatched: number;
}

export interface LandscapeView {
  /** Site affiché (liens vers ses paramètres). */
  siteId: string;
  /** Dernière semaine de la période (celle des chiffres) ; null si aucune donnée. */
  week: IsoDay | null;
  /** Appareil de la série affichée. */
  device: RankDevice;
  /** Instant de la lecture (ISO) : référence des âges. */
  asOf: string;
  /** Fraîcheur des relevés qui composent les chiffres (dates réelles, âges, relevés reportés, anciens). */
  freshness: ViewFreshness;
  /** Première et dernière semaine de la période courante qui ont des données. */
  weeksInPeriod: number;
  trackedKeywords: number;
  checkedKeywords: number;
  visibility: KpiSeries;
  estimatedTraffic: KpiSeries;
  /**
   * Position moyenne des seuls mots-clés CLASSÉS (définition unique, voir `rank-metrics-average.ts`) : `value`, `previous` et les courbes
   * l'excluent tous les non classés. `value` est null si aucun mot-clé n'est classé. Même chiffre que `observedAveragePosition`.
   */
  averagePosition: KpiSeries;
  /** Base de la moyenne : « `ranked` classés sur `total` ». */
  averagePositionBasis: { ranked: number; total: number; excluded?: number };
  observedAveragePosition?: number | null;
  unrankedCount?: number;
  /**
   * Part de voix parmi le site et les concurrents suivis (estimation). null = indicateur MASQUÉ : aucun concurrent suivi, l'écran
   * invite à en ajouter. `value` est null quand personne n'est classé.
   */
  shareOfVoice: KpiSeries | null;
  /** Nombre de concurrents suivis pris en compte dans la part de voix (0 = indicateur masqué). */
  shareOfVoiceCompetitors: number;
  distribution: PositionDistribution;
  moves: MovesSummary;
  variations: VariationSummary[];
  /** Résumé écrit, 2 à 5 phrases au vouvoiement (voir `buildLandscapeSummary`). */
  summary: string[];
  /** 10 mots-clés au plus fort trafic estimé (classés seulement). */
  bestKeywords: BestKeyword[];
  /** 5 plus forts impacts positifs / négatifs (trafficImpact), `entered` et `left` inclus. */
  topGains: KeywordMove[];
  topLosses: KeywordMove[];
  /** 10 pages d'arrivée au plus fort trafic estimé. */
  landingPages: LandingPage[];
  /** Courbe de taux de clic utilisée par les indicateurs (calibrée sur les données du site ou standard). Absent = standard. */
  ctrCurve?: CtrCurveInfo;
  /** Origine de la demande des mots-clés relevés (volume, impressions Google, aucune). Absent = non calculée. */
  demandCoverage?: DemandCoverage;
}

// ─────────────────────────────────────────────────────────────
// Vue « Vue d'ensemble »
// ─────────────────────────────────────────────────────────────

/** Les indicateurs de la courbe, au choix de l'utilisateur. */
export const OVERVIEW_INDICATORS = ["visibility", "traffic", "position", "shareOfVoice", "top3", "top10", "ranked"] as const;
export type OverviewIndicator = (typeof OVERVIEW_INDICATORS)[number];

export interface OverviewRow {
  keywordId: string;
  query: string;
  /** Libellé du lieu PROPRE du mot-clé ; null ou absent = lieu du site. Distingue deux lieux d'une même requête. */
  place?: string | null;
  tags: string[];
  /** Position actuelle (dernière semaine) ; null = non classé OU jamais relevé (voir `checked`). */
  position: number | null;
  /** Le mot-clé a-t-il au moins un relevé ? Faux = « pas encore relevé ». */
  checked: boolean;
  /** « À confirmer », « Non confirmé » ou « Non mesuré au-delà du rang N » ; absent = relevé sûr. */
  positionNote?: string;
  previousPosition: number | null;
  places: number | null;
  kind: MoveKind | null;
  /** Position de chaque concurrent suivi, par domaine (clé = domaine normalisé), dans le top 100 de la dernière semaine ; null = absent. */
  competitorPositions: Record<string, number | null>;
  /** Concurrents non trouvés sur une page tronquée : « Non mesuré au-delà du rang N » (par domaine). */
  competitorNotes?: Record<string, string>;
  volume: number | null;
  difficulty: number | null;
  intent: KeywordIntent | null;
  cpc: number | null;
  features: SerpFeature[];
  ownFeatures: SerpFeature[];
  url: string | null;
  targetPage: string | null;
  estimatedTraffic: number | null;
  /** Semaine du dernier relevé de ce mot-clé. */
  week: IsoDay | null;
  /** Date RÉELLE du dernier relevé (ISO) et son âge en jours à `asOf` de la vue ; null si pas relevé ou date inconnue. */
  checkedAt?: string | null;
  ageDays?: number | null;
  /** Relevé de plus de `STALE_AFTER_DAYS` jours : à marquer « ancien ». */
  stale?: boolean;
  /** Le relevé vient d'une semaine précédente celle des chiffres (« dernier relevé connu du … »). */
  carried?: boolean;
  /** Semaine du relevé précédent qui sert de base à `places` / `previousPosition` ; null si aucun. */
  previousWeek?: IsoDay | null;
  /** Position du même mot-clé sur l'autre appareil. */
  otherDevice?: OtherDevicePosition;
  /**
   * Demande mensuelle d'après les impressions Google de la requête exacte (Search Console, 28 derniers jours ramenés au mois), utilisée
   * pour le trafic estimé parce que le volume de recherche est inconnu. Absent ou null = non utilisée (volume connu, ou aucune impression).
   */
  impressionDemand?: number | null;
  /** Statut de collecte du dernier relevé affiché (« OK » | « SUSPECT »). Absent = « OK ». */
  status?: RankCheckStatus;
  /** État de confirmation automatique (`:cf`) du dernier relevé affiché. */
  confirmStatus?: RankConfirmStatus;
}

export interface OverviewView {
  week: IsoDay | null;
  /** Appareil de la série affichée. */
  device: RankDevice;
  /** Instant de la lecture (ISO) : référence des âges. */
  asOf: string;
  freshness: ViewFreshness;
  /** Une entrée par semaine de la période courante, croissant. */
  series: WeeklyIndicators[];
  /** Période précédente (comparaison), même format ; vide si pas de comparaison. */
  previousSeries: WeeklyIndicators[];
  /**
   * Part de voix : `available` faux (aucun concurrent suivi) = indicateur à masquer et à remplacer par une invitation à ajouter
   * des concurrents ; `shareOfVoicePct` des séries est alors null. `competitors` = nombre de concurrents suivis.
   */
  shareOfVoice: { available: boolean; competitors: number };
  rows: OverviewRow[];
  competitors: { domain: string; name: string | null }[];
  /** Propositions de l'Agent SEO (statut PROPOSED) du site, pour les valider ou les écarter. Les mots-clés écartés ou retirés viennent de `rank-keyword-admin.ts`. */
  proposals: ProposedKeyword[];
  /** Courbe de taux de clic utilisée par les indicateurs (calibrée sur les données du site ou standard). Absent = standard. */
  ctrCurve?: CtrCurveInfo;
  /** Origine de la demande des mots-clés relevés (volume, impressions Google, aucune). Absent = non calculée. */
  demandCoverage?: DemandCoverage;
  /** Mots-clés de la sélection sans mesure (absents des séries et des indicateurs). Absent = aucun. */
  excludedCount?: number;
}

export interface ProposedKeyword {
  id: string;
  query: string;
  /** Libellé du lieu PROPRE de la proposition ; null ou absent = lieu du site. */
  place?: string | null;
  reason: string | null;
  page: string | null;
}

// ─────────────────────────────────────────────────────────────
// Vue « Pages »
// ─────────────────────────────────────────────────────────────

/** Page cible prévue comparée à la page réellement classée. */
export type TargetState =
  | "match" // classé avec la page cible
  | "mismatch" // classé, mais avec une autre page que la cible
  | "no-target" // classé, aucune page cible prévue
  | "unranked"; // non classé (ou jamais relevé) : rien à comparer

export interface PageKeyword {
  keywordId: string;
  query: string;
  position: number;
  places: number | null;
  volume: number | null;
  estimatedTraffic: number | null;
  /** Cette page est la page cible du mot-clé. */
  isTarget: boolean;
  /**
   * Demande mensuelle d'après les impressions Google de la requête exacte (Search Console, 28 derniers jours ramenés au mois), utilisée
   * pour le trafic estimé parce que le volume de recherche est inconnu. Absent ou null = non utilisée (volume connu, ou aucune impression).
   */
  impressionDemand?: number | null;
}

export interface PageRow {
  url: string;
  keywords: PageKeyword[];
  averagePosition: number;
  estimatedTraffic: number | null;
  top3: number;
  top10: number;
}

export interface TargetRow {
  keywordId: string;
  query: string;
  targetPage: string | null;
  rankedUrl: string | null;
  position: number | null;
  state: TargetState;
  volume: number | null;
  /** Date réelle du relevé (ISO) et âge en jours à l'instant de la lecture ; null si inconnue. */
  checkedAt: string | null;
  ageDays: number | null;
}

export interface PagesView {
  week: IsoDay | null;
  /** Pages classées, du plus fort trafic estimé au plus faible. */
  pages: PageRow[];
  targets: TargetRow[];
  /** Mots-clés retirés de `targets` et `states` faute de mesure (erreur, page tronquée, doute non confirmé). */
  excludedTargets: number;
  /** Compteurs par état (mots-clés suivis relevés). */
  states: Record<TargetState, number>;
}

// ─────────────────────────────────────────────────────────────
// Vue « Cannibalisation »
// ─────────────────────────────────────────────────────────────

export interface CannibalizingUrl {
  url: string;
  bestPosition: number;
  /** Dernière semaine où cette URL a été la page classée ; nombre de semaines où elle l'a été. */
  lastWeek: IsoDay;
  weeks: number;
  /** C'est la page classée à la dernière semaine. */
  current: boolean;
}

export interface CannibalizedKeyword {
  keywordId: string;
  query: string;
  volume: number | null;
  position: number | null;
  positionNote?: string;
  targetPage: string | null;
  /** Au moins 2 URL, de la plus récente à la plus ancienne. */
  urls: CannibalizingUrl[];
  /** Trafic estimé mensuel concerné (volume × CTR de la meilleure position). */
  estimatedTraffic: number | null;
  /**
   * Demande mensuelle d'après les impressions Google de la requête exacte (Search Console, 28 derniers jours ramenés au mois), utilisée
   * pour le trafic estimé parce que le volume de recherche est inconnu. Absent ou null = non utilisée (volume connu, ou aucune impression).
   */
  impressionDemand?: number | null;
}

export interface CannibalizationView {
  /** Mots-clés relevés avec une position sur la période (base du score). */
  rankedKeywords: number;
  cannibalized: CannibalizedKeyword[];
  /** Score de santé : % de mots-clés (classés au moins une fois sur la période) SANS cannibalisation ; null si aucun mot-clé classé. */
  healthPct: number | null;
}

// ─────────────────────────────────────────────────────────────
// Vue « Éléments SERP »
// ─────────────────────────────────────────────────────────────

export interface SerpFeatureKeyword {
  keywordId: string;
  query: string;
  position: number | null;
  positionNote?: string;
  volume: number | null;
  /** Le site occupe cet élément sur ce mot-clé. */
  owned: boolean;
  /** Domaines occupant l'élément sur ce mot-clé, hors votre site ; vide si inconnus (`holdersKnown` faux) ou non identifiés. */
  holders: string[];
  /** Les occupants de ce relevé sont-ils connus ? Faux pour un relevé d'avant leur enregistrement. */
  holdersKnown: boolean;
}

/** Un domaine qui occupe un élément, avec le nombre de mots-clés concernés. */
export interface SerpHolder {
  domain: string;
  keywords: number;
  /** C'est un concurrent suivi du site (ou l'un de ses sous-domaines). */
  isCompetitor: boolean;
}

export interface SerpFeatureRow {
  feature: SerpFeature;
  label: string;
  /** Mots-clés (dernier relevé) où l'élément est présent ; parmi eux, ceux où le site l'occupe ; les autres = occupé par un autre site. */
  present: number;
  owned: number;
  /** present − owned : l'élément existe mais le site ne l'occupe pas. */
  opportunities: number;
  /** present ÷ mots-clés relevés, en % (1 décimale). */
  presentPct: number | null;
  keywords: SerpFeatureKeyword[];
  /** Domaines les plus fréquents sur cet élément (5 au plus, hors votre site), mots-clés décroissants. Vide si aucun occupant connu. */
  topHolders: SerpHolder[];
}

export interface SerpMatrixRow {
  keywordId: string;
  query: string;
  position: number | null;
  positionNote?: string;
  volume: number | null;
  features: SerpFeature[];
  ownFeatures: SerpFeature[];
  /** Occupants connus par élément, hors votre site. */
  holders: Partial<Record<SerpFeature, string[]>>;
  /** Faux : relevé d'avant l'enregistrement des occupants (donnée absente). */
  holdersKnown: boolean;
  /** Éléments présents, non occupés par le site, sans occupant identifié par le fournisseur (relevé récent uniquement). */
  unidentified: SerpFeature[];
  /** Date réelle du relevé (ISO) et âge en jours à l'instant de la lecture ; null si inconnue. */
  checkedAt: string | null;
  ageDays: number | null;
}

export interface SerpFeaturesView {
  week: IsoDay | null;
  checkedKeywords: number;
  features: SerpFeatureRow[];
  /** Une ligne par mot-clé relevé : éléments présents / occupés / occupants (matrice du tableau). */
  matrix: SerpMatrixRow[];
  /** Domaines des concurrents suivis du site, pour les mettre en évidence dans les listes d'occupants. */
  competitorDomains: string[];
  /** Au moins un relevé affiché n'a pas ses occupants enregistrés (relevé ancien) : afficher l'avertissement. */
  holdersMissing: boolean;
}

// ─────────────────────────────────────────────────────────────
// Bloc du tableau de bord (page Projets et vue d'ensemble d'un site)
// ─────────────────────────────────────────────────────────────

/** `SiteRankSummary` de base + ce qu'il faut au bloc « Visibilité et positions » (mêmes champs, plus de détail). */
export interface SiteRankBlockData extends SiteRankSummary {
  /** Mots-clés suivis qui ont au moins un relevé (appareil du résumé). */
  checkedKeywords: number;
  top3: number;
  top10: number;
  /** Visibilité (%) semaine par semaine, 12 semaines au plus, du plus ancien au plus récent. */
  sparkline: number[];
  /** Appareil sur lequel le résumé est calculé. */
  device: RankDevice | null;
  /** Position moyenne des seuls mots-clés classés (exclut les non-classés / hors top 100). */
  observedAveragePosition?: number | null;
  /** Nombre de mots-clés non classés / hors top 100. */
  unrankedCount?: number;
  /** Relevés exclus de la dernière semaine (absence non établie). Absent = aucun. */
  excludedCount?: number;
}
