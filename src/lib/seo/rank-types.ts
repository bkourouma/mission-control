/**
 * Types et constantes partagés du suivi des positions (F4) et des concurrents (F12).
 * Côté serveur ET navigateur : aucun import de Prisma ni de Node ici. Contrat complet : docs/ARCHITECTURE.md, section « Module SEO ».
 *
 * Qui écrit quoi :
 * - collecte : SeoKeyword, SeoRankCheck, SeoKeywordMetric (et DataForSeoSpend via le client DataForSEO) ;
 * - positions : lit seulement ; calcule les indicateurs F4 ;
 * - concurrents : lit SeoRankCheck et écrit SeoLabsCache (via le client DataForSEO) ; calcule F12.
 */
import { readMonthlyCapUsd } from "@/lib/dataforseo/caps";

/** Jour au format AAAA-MM-JJ (même convention que le reste du module). */
export type IsoDay = string;

// ─────────────────────────────────────────────────────────────
// Appareils, lieux
// ─────────────────────────────────────────────────────────────

/** Appareils relevés (un relevé par mot-clé, appareil, lieu et semaine). */
export const RANK_DEVICES = ["desktop", "mobile"] as const;
export type RankDevice = (typeof RANK_DEVICES)[number];

export const RANK_DEVICE_LABELS: Record<RankDevice, string> = { desktop: "Ordinateur", mobile: "Mobile" };

/** Libellés courts des badges et des comparaisons « Desktop 4 · Mobile 1 » (l'écran de réglages garde « Ordinateur »). */
export const RANK_DEVICE_BADGE_LABELS: Record<RankDevice, string> = { desktop: "Desktop", mobile: "Mobile" };

/** L'autre appareil (celui de la série qui n'est pas affichée). */
export const otherDeviceOf = (device: RankDevice): RankDevice => (device === "desktop" ? "mobile" : "desktop");

export function isRankDevice(value: unknown): value is RankDevice {
  return value === "desktop" || value === "mobile";
}

/** Valeur de `locationCode` des relevés repris de Serper dont le pays n'a pas de code connu : lieu inconnu. */
export const UNKNOWN_LOCATION_CODE = 0;

// ─────────────────────────────────────────────────────────────
// Éléments de la page de résultats
// ─────────────────────────────────────────────────────────────

/** Éléments de la page de résultats suivis (noms stables, enregistrés tels quels dans SeoRankCheck.features / ownFeatures). */
export const SERP_FEATURES = [
  "ai_overview",
  "featured_snippet",
  "local_pack",
  "people_also_ask",
  "knowledge_graph",
  "images",
  "video",
] as const;
export type SerpFeature = (typeof SERP_FEATURES)[number];

export const SERP_FEATURE_LABELS: Record<SerpFeature, string> = {
  ai_overview: "AI Overview",
  featured_snippet: "Extrait optimisé",
  local_pack: "Pack local",
  people_also_ask: "Autres questions posées",
  knowledge_graph: "Panneau de connaissances",
  images: "Images",
  video: "Vidéos",
};

/** Occupants des éléments de la page de résultats : `{ <élément>: [domaines] }` (SeoRankCheck.featureHolders). */
export type FeatureHolders = Partial<Record<SerpFeature, string[]>>;

/** Nombre maximal de domaines enregistrés par élément et par relevé. */
export const MAX_HOLDERS_PER_FEATURE = 10;

export function isSerpFeature(value: unknown): value is SerpFeature {
  return typeof value === "string" && (SERP_FEATURES as readonly string[]).includes(value);
}

// ─────────────────────────────────────────────────────────────
// Intention de recherche
// ─────────────────────────────────────────────────────────────

/** Valeurs de `main_intent` de DataForSEO, enregistrées telles quelles dans SeoKeywordMetric.intent. */
export const KEYWORD_INTENTS = ["informational", "navigational", "commercial", "transactional"] as const;
export type KeywordIntent = (typeof KEYWORD_INTENTS)[number];

export const KEYWORD_INTENT_LABELS: Record<KeywordIntent, string> = {
  informational: "Informationnelle",
  navigational: "Navigationnelle",
  commercial: "Commerciale",
  transactional: "Transactionnelle",
};

export function isKeywordIntent(value: unknown): value is KeywordIntent {
  return typeof value === "string" && (KEYWORD_INTENTS as readonly string[]).includes(value);
}

// ─────────────────────────────────────────────────────────────
// Positions
// ─────────────────────────────────────────────────────────────

/** Profondeur relevée : les 100 premiers résultats naturels. */
export const RANK_DEPTH = 100;

/**
 * Position comptée pour un non classé dans l'ANCIENNE position moyenne « pénalisée » (spec F4), conservée pour la compatibilité des
 * données. Ce chiffre n'est JAMAIS affiché comme une position : l'affichage est `NOT_RANKED_LABEL`, et les moyennes affichées
 * n'incluent que les mots-clés classés (voir `rank-metrics-average.ts`).
 */
export const NOT_RANKED_POSITION = 100;

/** Unique libellé d'un mot-clé non classé (position `null`) : jamais « >100 » ni « 100 ». Couvre aussi un site non reconnu dans les résultats. */
export const NOT_RANKED_LABEL = "Hors top 100";

/** Libellé de la colonne « Position Search Console » : autre périmètre que le relevé, donc non comparable. */
export const GSC_POSITION_LABEL = "Moyenne Search Console 28 j, tous pays et appareils — non comparable au relevé";
/** Version courte de l'en-tête de colonne (le libellé complet va en infobulle et en note). */
export const GSC_POSITION_SHORT_LABEL = "Moy. Search Console 28 j";

/** Tranches de la répartition des positions (spec F4 et F12). */
export const POSITION_BUCKETS = [
  { id: "top3", label: "Top 3", min: 1, max: 3 },
  { id: "4-10", label: "4 à 10", min: 4, max: 10 },
  { id: "11-20", label: "11 à 20", min: 11, max: 20 },
  { id: "21-50", label: "21 à 50", min: 21, max: 50 },
  { id: "51-100", label: "51 à 100", min: 51, max: 100 },
] as const;
export type PositionBucketId = (typeof POSITION_BUCKETS)[number]["id"];

/** Tranche d'une position ; null si non classé (absent du top 100) ou hors bornes. */
export function bucketOf(position: number | null | undefined): PositionBucketId | null {
  if (position == null || !Number.isFinite(position)) return null;
  const p = Math.round(position);
  return POSITION_BUCKETS.find((b) => p >= b.min && p <= b.max)?.id ?? null;
}

/** Variations affichées (jours). */
export const VARIATION_WINDOWS = [7, 30, 90] as const;
export type VariationWindow = (typeof VARIATION_WINDOWS)[number];

/**
 * Un résultat naturel compact d'un relevé : `[rang, domaine, url?]`. Le rang est la position naturelle (rank_group),
 * le domaine est sans « www. » en minuscules ; l'URL n'est gardée que pour le top 10 (au-delà : absente).
 * SeoRankCheck.results est un JSON `RankResult[]` trié par rang croissant (100 entrées au plus).
 */
export type RankResult = [rank: number, domain: string, url?: string];

/** Statuts explicites de collecte d'un relevé `SeoRankCheck`. */
export const RANK_CHECK_STATUSES = ["OK", "ERREUR", "SUSPECT"] as const;
export type RankCheckStatus = (typeof RANK_CHECK_STATUSES)[number];

export function isRankCheckStatus(value: unknown): value is RankCheckStatus {
  return typeof value === "string" && (RANK_CHECK_STATUSES as readonly string[]).includes(value);
}

/** Motifs normalisés associés au statut d'un relevé `SeoRankCheck`. */
export type RankStatusReason =
  | "empty_serp"
  | "degraded_serp"
  | "goto_unresolved"
  | "no_results_40102"
  | "sudden_drop"
  | "burst_drop"
  | "confirmed_null"
  /** Site absent, mais la page de résultats n'a été lue qu'en partie : rien n'est mesuré au-delà de `depthRead`. */
  | "truncated_serp"
  /** DataForSEO n'a pas rendu le relevé (tâche échouée, inconnue ou expirée). */
  | "task_failed";

/** État du cycle de confirmation automatique bornée (`:cf`) d'un relevé `SeoRankCheck`. */
export const RANK_CONFIRM_STATUSES = ["NONE", "PENDING", "CONFIRMED", "UNCONFIRMED_CAP", "EXPIRED"] as const;
export type RankConfirmStatus = (typeof RANK_CONFIRM_STATUSES)[number];

export function isRankConfirmStatus(value: unknown): value is RankConfirmStatus {
  return typeof value === "string" && (RANK_CONFIRM_STATUSES as readonly string[]).includes(value);
}

/** Couple compact `[rang, url]` d'une page propre du domaine classée dans le top 100 (`SeoRankCheck.ownUrls`). */
export type OwnUrlEntry = [rank: number, url: string];

/** Nombre maximal d'URLs propres du domaine enregistrées dans `SeoRankCheck.ownUrls`. */
export const MAX_OWN_URLS = 5;

/** Une ligne SeoRankCheck lue, JSON déjà décodé. */
export interface RankCheck {
  id: number;
  /** null = relevé orphelin (le Site a été supprimé ; il reste lié à son mot-clé et revient avec lui, voir `adoptOrphans`). */
  siteId: string | null;
  keywordId: string;
  device: RankDevice;
  locationCode: number;
  languageCode: string;
  /** Lundi de la semaine du relevé (AAAA-MM-JJ). */
  weekStart: IsoDay;
  checkedAt: Date;
  /** Position naturelle du site (1-100) ; null = non classé dans le top 100. */
  position: number | null;
  url: string | null;
  /** Éléments présents sur la page de résultats. */
  features: SerpFeature[];
  /** Éléments occupés par le site (sous-ensemble de `features`). */
  ownFeatures: SerpFeature[];
  /**
   * Domaines occupant chaque élément (minuscules, sans www., 10 au plus par élément, ordre d'apparition). `{}` pour un relevé
   * d'avant l'enregistrement des occupants : voir `holdersKnown` (rank-feature-holders.ts) pour distinguer « donnée absente »
   * de « occupant non identifié ».
   */
  featureHolders: FeatureHolders;
  results: RankResult[];
  /** « dataforseo », ou « serper » pour l'historique repris (top 10 seulement, appareil desktop). */
  source: string;
  taskId: string | null;
  status?: RankCheckStatus;
  statusReason?: string | null;
  organicCount?: number | null;
  ownUrls?: OwnUrlEntry[];
  confirmStatus?: RankConfirmStatus;
  confirmedAt?: Date | null;
  /** Rang jusqu'auquel la page de résultats a été lue ; null = inconnu. Voir `rank-measure.ts`. */
  depthRead?: number | null;
}

/** Une ligne SeoKeywordMetric lue, JSON déjà décodé. */
export interface KeywordMetric {
  query: string;
  locationCode: number;
  languageCode: string;
  volume: number | null;
  /** Difficulté 0-100. */
  difficulty: number | null;
  intent: KeywordIntent | null;
  /** Coût par clic, en dollars. */
  cpc: number | null;
  /** Densité concurrentielle 0-1 (Google Ads). */
  competition: number | null;
  /** Volumes des 12 derniers mois, du plus ancien au plus récent (12 entrées au plus). */
  trend: number[];
  collectedAt: Date;
}

// ─────────────────────────────────────────────────────────────
// Dépense DataForSEO
// ─────────────────────────────────────────────────────────────

/**
 * Plafond mensuel de dépense DataForSEO, en dollars (décision de l'utilisateur, tout compris). 50 $ par défaut ; réglable côté
 * serveur par `DATAFORSEO_MONTHLY_CAP_USD` (voir `@/lib/dataforseo/caps`). Les écrans lisent le plafond renvoyé par le serveur.
 */
export const DATAFORSEO_MONTHLY_CAP_USD = readMonthlyCapUsd();

/** État du compteur de dépense du mois, affiché dans l'interface. */
export interface SpendStatus {
  /** Mois (AAAA-MM, UTC). */
  month: string;
  spentUsd: number;
  capUsd: number;
  remainingUsd: number;
  /** Plafond atteint : les relevés sont en pause jusqu'au mois suivant. */
  paused: boolean;
  /** Identifiants DataForSEO renseignés ? Sinon aucun relevé n'est possible. */
  configured: boolean;
}

// ─────────────────────────────────────────────────────────────
// Caches Labs (concurrents)
// ─────────────────────────────────────────────────────────────

/** Types de réponse Labs mis en cache dans SeoLabsCache.kind. */
export const LABS_CACHE_KINDS = ["domain_overview", "ranked_keywords", "domain_intersection"] as const;
export type LabsCacheKind = (typeof LABS_CACHE_KINDS)[number];

/** Durée de validité d'un cache Labs : 30 jours (spec F12). */
export const LABS_CACHE_TTL_DAYS = 30;

/** Un cache Labs est-il encore valable à la date `now` ? */
export function isLabsCacheFresh(collectedAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - collectedAt.getTime() < LABS_CACHE_TTL_DAYS * 86_400_000;
}

/** Écart de mots-clés : les six catégories de la spec F12. */
export const KEYWORD_GAP_CATEGORIES = ["shared", "missing", "weak", "strong", "untapped", "unique"] as const;
export type KeywordGapCategory = (typeof KEYWORD_GAP_CATEGORIES)[number];

export const KEYWORD_GAP_LABELS: Record<KeywordGapCategory, string> = {
  shared: "Partagés",
  missing: "Manquants",
  weak: "Faibles",
  strong: "Forts",
  untapped: "Inexploités",
  unique: "Uniques",
};

/** Nombre maximal de concurrents suivis par site et de domaines dans un écart de mots-clés. */
export const MAX_TRACKED_COMPETITORS = 10;
export const MAX_GAP_COMPETITORS = 6;

// ─────────────────────────────────────────────────────────────
// Résumé pour le tableau de bord (écrit par le suivi des positions, affiché par le bloc « Visibilité et positions »)
// ─────────────────────────────────────────────────────────────

/** Bloc « Visibilité et positions » de la page Projets et de la vue d'ensemble. Vide (`hasData: false`) tant qu'aucun relevé n'existe. */
export interface SiteRankSummary {
  siteId: string;
  hasData: boolean;
  trackedKeywords: number;
  /** Semaine (lundi) du dernier relevé ; null si aucun. */
  lastWeek: IsoDay | null;
  /** Visibilité en % (0-100) et semaine précédente pour la variation. */
  visibilityPct: number | null;
  previousVisibilityPct: number | null;
  /** Position moyenne (non classé = 100). */
  averagePosition: number | null;
  previousAveragePosition: number | null;
  estimatedTraffic: number | null;
}

// ─────────────────────────────────────────────────────────────
// Semaines et JSON : fonctions pures
// ─────────────────────────────────────────────────────────────

/** Lundi (UTC) de la semaine de `date`, au format AAAA-MM-JJ. Clé de semaine de SeoRankCheck.weekStart. */
export function weekStartOf(date: Date): IsoDay {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // lundi = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Décode un tableau JSON stocké en texte ; tableau vide si le texte est invalide. */
export function parseJsonArray(text: string | null | undefined): unknown[] {
  if (!text) return [];
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** Décode SeoRankCheck.features / ownFeatures : ne garde que les éléments connus, sans doublon. */
export function parseSerpFeatures(text: string | null | undefined): SerpFeature[] {
  return [...new Set(parseJsonArray(text).filter(isSerpFeature))];
}

/**
 * Décode SeoRankCheck.featureHolders : JSON invalide -> {} ; ne garde que les éléments connus et des chaînes non vides
 * (sans doublon, ordre conservé) ; un élément sans domaine valide est omis.
 */
export function parseFeatureHolders(text: string | null | undefined): FeatureHolders {
  if (!text) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const out: FeatureHolders = {};
  for (const feature of SERP_FEATURES) {
    const raw = record[feature];
    if (!Array.isArray(raw)) continue;
    const domains = [...new Set(raw.filter((d): d is string => typeof d === "string" && d.trim() !== "").map((d) => d.trim().toLowerCase()))];
    if (domains.length > 0) out[feature] = domains;
  }
  return out;
}

/** Décode SeoRankCheck.results : ignore les entrées mal formées. */
export function parseRankResults(text: string | null | undefined): RankResult[] {
  const out: RankResult[] = [];
  for (const item of parseJsonArray(text)) {
    if (!Array.isArray(item)) continue;
    const [rank, domain, url] = item;
    if (typeof rank !== "number" || !Number.isFinite(rank) || typeof domain !== "string") continue;
    out.push(typeof url === "string" ? [rank, domain, url] : [rank, domain]);
  }
  return out;
}

/** Décode SeoRankCheck.ownUrls : ignore les entrées mal formées, au plus MAX_OWN_URLS couples `[rang, url]`. */
export function parseOwnUrls(text: string | null | undefined): OwnUrlEntry[] {
  const out: OwnUrlEntry[] = [];
  for (const item of parseJsonArray(text)) {
    if (out.length >= MAX_OWN_URLS) break;
    if (!Array.isArray(item)) continue;
    const [rank, url] = item;
    if (typeof rank !== "number" || !Number.isFinite(rank) || typeof url !== "string" || !url.trim()) continue;
    out.push([rank, url]);
  }
  return out;
}

/** Décode SeoKeyword.tags : étiquettes en minuscules, sans doublon ni vide. */
export function parseTags(text: string | null | undefined): string[] {
  const tags = parseJsonArray(text).filter((t): t is string => typeof t === "string").map((t) => t.trim().toLowerCase()).filter(Boolean);
  return [...new Set(tags)];
}

/** Décode SeoKeywordMetric.trend : nombres seulement. */
export function parseTrend(text: string | null | undefined): number[] {
  return parseJsonArray(text).filter((n): n is number => typeof n === "number" && Number.isFinite(n));
}
