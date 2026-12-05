/**
 * Types et constantes du module Backlinks et autorité de domaine (lot 3).
 *
 * Module PUR (aucun import serveur) : importable côté navigateur ET côté serveur. Tout est sérialisable en JSON
 * (dates en texte ISO 8601). Un chiffre inconnu vaut `null`, jamais 0.
 *
 * Vocabulaire : « relevé » = ensemble d'appels DataForSEO (résumé, domaines référents, liens, ancres, historique) lancé
 * À LA DEMANDE, après un devis ; « instantané » = relevé enregistré (rétention : 12 par site).
 * L'autorité 0-100 est le `rank` DataForSEO (0-1000) ramené sur 100 : une estimation, pas une mesure officielle.
 */
import type {
  AnchorItem,
  BacklinkItem,
  BacklinksList,
  BacklinksSummary,
  HistoryPoint,
  ReferringDomainItem,
} from "@/lib/dataforseo/backlinks-types";

export type { AnchorItem, BacklinkItem, BacklinksList, BacklinksSummary, HistoryPoint, ReferringDomainItem };

// ─────────────────────────────────────────────────────────────
// Constantes
// ─────────────────────────────────────────────────────────────

/** Instantanés gardés par site ; au-delà, les plus anciens sont supprimés (avec leurs lignes). */
export const SNAPSHOT_RETENTION = 12;

/** Libellé de l'autorité, à afficher partout. */
export const AUTHORITY_LABEL = "Autorité du domaine (estimation DataForSEO)";

/** Les appels d'un relevé, dans l'ordre d'exécution. */
export const SURVEY_CALL_IDS = ["summary", "domains", "links", "anchors", "history"] as const;
export type SurveyCallId = (typeof SURVEY_CALL_IDS)[number];

/** Appels sans lesquels il n'y a pas d'instantané ; l'historique est facultatif (un échec est toléré). */
export const SURVEY_REQUIRED_CALLS: readonly SurveyCallId[] = ["summary", "domains", "links", "anchors"];

export const SURVEY_CALL_LABELS: Record<SurveyCallId, string> = {
  summary: "Résumé du domaine (autorité, totaux)",
  domains: "Domaines référents",
  links: "Liens entrants",
  anchors: "Textes d'ancre",
  history: "Historique du domaine",
};

/** Éléments demandés par appel (limite DataForSEO : 1000 par requête). */
export interface SurveyLimits {
  domains: number;
  links: number;
  anchors: number;
}
export const SURVEY_LIMITS: SurveyLimits = { domains: 500, links: 1000, anchors: 200 };

/** Mois d'historique demandés (l'historique couvre au plus les 12 derniers mois). */
export const HISTORY_MONTHS = 12;

/** Valeurs de `SeoLabsCache.kind` des relevés de backlinks (validité 30 jours, comme les autres appels DataForSEO). */
export const BACKLINKS_CACHE_KINDS: Record<SurveyCallId, string> = {
  summary: "bl_summary",
  domains: "bl_domains",
  links: "bl_links",
  anchors: "bl_anchors",
  history: "bl_history",
};

/** Lieu et langue de la clé du cache : les backlinks ne dépendent ni de l'un ni de l'autre (colonnes obligatoires). */
export const BACKLINKS_CACHE_LOCATION_CODE = 0;
export const BACKLINKS_CACHE_LANGUAGE_CODE = "und";

/** Concurrents suivis comparés au plus (limite des concurrents suivis du site). */
export const MAX_COMPARED_COMPETITORS = 10;

// ─────────────────────────────────────────────────────────────
// Ancres
// ─────────────────────────────────────────────────────────────

export const ANCHOR_CATEGORIES = ["brand", "naked", "generic", "keyword", "other"] as const;
export type AnchorCategory = (typeof ANCHOR_CATEGORIES)[number];

export const ANCHOR_CATEGORY_LABELS: Record<AnchorCategory, string> = {
  brand: "Marque",
  naked: "Adresse nue",
  generic: "Générique",
  keyword: "Mot-clé",
  other: "Autre",
};

/** Ce qu'il faut savoir du site pour classer une ancre. */
export interface AnchorContext {
  /** Domaine du site, normalisé (« exemple.com »). */
  domain: string;
  /** Termes de marque en minuscules et sans accent (nom du site, domaine sans extension). */
  brandTerms: string[];
  /** Mots-clés suivis du site (texte brut). */
  keywords: string[];
}

export interface AnchorShare {
  category: AnchorCategory;
  /** Liens portant ce type d'ancre. */
  backlinks: number;
  /** Part des liens analysés, 0-100 (1 décimale). */
  percent: number;
}

export interface TopAnchor {
  anchor: string;
  category: AnchorCategory;
  backlinks: number;
  referringDomains: number | null;
}

// ─────────────────────────────────────────────────────────────
// Instantané
// ─────────────────────────────────────────────────────────────

/** Ligne d'un lien entrant gardée dans un instantané (table `SeoBacklink`). */
export interface BacklinkRow {
  urlFrom: string;
  urlTo: string;
  domainFrom: string;
  anchor: string | null;
  dofollow: boolean;
  firstSeen: string | null;
  lastSeen: string | null;
  /** Rang du domaine source, 0-1000. */
  domainRank: number | null;
}

/** Ligne d'un domaine référent gardée dans un instantané (table `SeoReferringDomain`). */
export interface ReferringDomainRow {
  domain: string;
  /** Rang DataForSEO, 0-1000. */
  rank: number | null;
  backlinks: number;
  firstSeen: string | null;
  country: string | null;
}

/**
 * Vues des listes affichées à l'écran : la ligne gardée en base plus le score de spam (0-100, estimation DataForSEO)
 * relu dans le cache du dernier relevé. `null` = inconnu (jamais 0). N'altère pas les types écrits en base.
 */
export interface ReferringDomainView extends ReferringDomainRow {
  spamScore: number | null;
}
export interface BacklinkView extends BacklinkRow {
  spamScore: number | null;
}

/** Répartitions gardées en JSON dans l'instantané (colonne « JSON des répartitions »). */
export interface SnapshotDistributions {
  v: 1;
  anchors: AnchorShare[];
  topAnchors: TopAnchor[];
  countries: Array<{ code: string; count: number }>;
  tlds: Array<{ tld: string; count: number }>;
  linkTypes: Array<{ type: string; count: number }>;
  /** Historique mensuel du domaine au moment du relevé (vide si indisponible). */
  history: HistoryPoint[];
  /** true = DataForSEO a plus d'éléments que ceux gardés : les comparaisons « nouveaux / perdus » sont alors approximatives. */
  truncated: { backlinks: boolean; referringDomains: boolean };
  spamScore: number | null;
  brokenBacklinks: number | null;
  referringPages: number | null;
}

/** Instantané prêt à être écrit (ou relu) : indicateurs, répartitions et lignes. */
export interface SnapshotData {
  /** Date du relevé (ISO). */
  date: string;
  totalBacklinks: number | null;
  referringDomains: number | null;
  dofollow: number | null;
  nofollow: number | null;
  /** Rang DataForSEO, 0-1000. */
  rank: number | null;
  costUsd: number;
  distributions: SnapshotDistributions;
  backlinks: BacklinkRow[];
  referringDomainRows: ReferringDomainRow[];
}

/** En-tête d'un instantané (cartes, courbe d'évolution). */
export interface SnapshotSummary {
  id: string;
  /** Date du relevé (ISO). */
  date: string;
  totalBacklinks: number | null;
  referringDomains: number | null;
  dofollow: number | null;
  nofollow: number | null;
  /** Rang DataForSEO, 0-1000. */
  rank: number | null;
  /** Autorité 0-100 (`rank / 10`), null si inconnue. */
  authority: number | null;
  costUsd: number;
}

// ─────────────────────────────────────────────────────────────
// Relevé : résultat des appels
// ─────────────────────────────────────────────────────────────

/** Données brutes d'un relevé complet, avant enregistrement. */
export interface SurveyData {
  domain: string;
  /** Date de fin du relevé (ISO) : la plus récente des dates de collecte des appels. Sert de date d'instantané. */
  collectedAt: string;
  summary: BacklinksSummary;
  referringDomains: BacklinksList<ReferringDomainItem>;
  backlinks: BacklinksList<BacklinkItem>;
  anchors: BacklinksList<AnchorItem>;
  /** null = historique indisponible. */
  history: HistoryPoint[] | null;
  /** Dépense réelle de CE passage (les appels servis par le cache coûtent 0). */
  costUsd: number;
  /** Appels servis par le cache. */
  cachedCalls: SurveyCallId[];
}

// ─────────────────────────────────────────────────────────────
// Devis
// ─────────────────────────────────────────────────────────────

export interface SurveyQuoteLine {
  id: string;
  label: string;
  /** Éléments demandés à DataForSEO (0 pour le résumé). */
  rows: number;
  /** Prix de l'appel s'il est lancé. */
  estimateUsd: number;
  /** true = servi par le cache (moins de 30 jours) : rien n'est facturé pour cette ligne. */
  cached: boolean;
  /** Date de collecte de la donnée en cache (ISO), null sinon. */
  cachedAt: string | null;
}

export interface SurveyQuote {
  lines: SurveyQuoteLine[];
  /** Somme des lignes non servies par le cache : ce que l'utilisateur va payer. */
  payableUsd: number;
  /** Ce qu'il reste du plafond mensuel (50 $ par défaut). */
  remainingUsd: number;
  /** true = payableUsd dépasse ce qu'il reste du plafond : le relevé est refusé. */
  exceedsCap: boolean;
  /** true = tout est en cache : rien à payer. */
  allCached: boolean;
}

// ─────────────────────────────────────────────────────────────
// Nouveaux et perdus
// ─────────────────────────────────────────────────────────────

export interface BacklinksDiffCounts {
  newLinks: number;
  lostLinks: number;
  newDomains: number;
  lostDomains: number;
  /** true = au moins un des deux instantanés est tronqué (voir `SnapshotDistributions.truncated`). */
  approximate: boolean;
  /** Date de l'instantané précédent (ISO). */
  previousDate: string;
}

export interface BacklinksDiff {
  newLinks: BacklinkRow[];
  lostLinks: BacklinkRow[];
  newDomains: ReferringDomainRow[];
  lostDomains: ReferringDomainRow[];
  approximate: boolean;
}

// ─────────────────────────────────────────────────────────────
// Comparaison d'autorité avec les concurrents suivis
// ─────────────────────────────────────────────────────────────

export interface AuthorityRow {
  domain: string;
  isOwn: boolean;
  /** Autorité 0-100, null si inconnue. */
  authority: number | null;
  rank: number | null;
  backlinks: number | null;
  referringDomains: number | null;
  /** Part des liens dofollow, 0-100, null si inconnue. */
  dofollowPercent: number | null;
  /** Date de collecte (ISO). */
  collectedAt: string | null;
  /** Écart d'autorité avec le site (autorité du domaine moins celle du site) ; null pour le site lui-même ou si inconnu. */
  gapToOwn: number | null;
}

export interface AuthorityComparison {
  /** Triées par autorité décroissante (inconnues en dernier). */
  rows: AuthorityRow[];
  /** Concurrents suivis sans donnée (pas encore comparés). */
  missing: string[];
}

// ─────────────────────────────────────────────────────────────
// Réponses d'API
// ─────────────────────────────────────────────────────────────

/** `GET /api/seo/:siteId/backlinks` : ne lance JAMAIS d'appel facturé. */
export interface BacklinksOverview {
  siteId: string;
  domain: string;
  /** Identifiants DataForSEO présents. */
  configured: boolean;
  /** Dépense du mois et plafond (global à tous les sites). */
  spend: { spentUsd: number; capUsd: number; remainingUsd: number; paused: boolean };
  latest: SnapshotSummary | null;
  previous: SnapshotSummary | null;
  /** Instantanés par date croissante (12 au plus). */
  series: SnapshotSummary[];
  distributions: SnapshotDistributions | null;
  /** null s'il n'y a pas deux instantanés. */
  diff: BacklinksDiffCounts | null;
  /** Devis d'un nouveau relevé (tient compte du cache). */
  quote: SurveyQuote;
  /** Concurrents suivis du site (pour la comparaison). */
  competitors: string[];
}

export interface PagedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  /** Listes domaines et liens : au moins une ligne du relevé a un score de spam (sinon l'écran masque la colonne). */
  spamAvailable?: boolean;
}

/** `POST /api/seo/:siteId/backlinks/releve` : le relevé a été exécuté (ou servi par le cache). */
export interface SurveyResult {
  snapshot: SnapshotSummary;
  /** Dépense réelle de ce passage. */
  costUsd: number;
  /** true = aucun appel facturé (tout venait du cache). */
  fromCacheOnly: boolean;
  /** false = un instantané identique existait déjà : rien n'a été ajouté. */
  created: boolean;
}

export type ComparisonStatus = "ready" | "needs_call" | "cap_reached" | "not_configured";

/** `GET` et `POST /api/seo/:siteId/backlinks/concurrents`. */
export interface ComparisonEnvelope {
  status: ComparisonStatus;
  comparison: AuthorityComparison | null;
  /** Devis des domaines qui manquent au cache (une ligne par domaine). */
  quote: SurveyQuote;
}

/** Codes applicatifs ajoutés à `{ error }` (voir `route-helpers.ts` des mots-clés pour les autres). */
export const BACKLINKS_ERROR_CODES = {
  /** 403 : l'API Backlinks de DataForSEO n'est pas souscrite sur ce compte. */
  subscriptionMissing: "subscription_missing",
  /** 409 : le devis a changé depuis celui que l'utilisateur a vu. */
  costChanged: "cost_changed",
} as const;

/** Message affiché quand la souscription Backlinks de DataForSEO est absente. */
export const SUBSCRIPTION_MISSING_MESSAGE =
  "L'API Backlinks de DataForSEO n'est pas activée sur votre compte. Activez-la sur app.dataforseo.com (page « Subscriptions »), puis relancez le relevé. Les données déjà enregistrées restent consultables.";

// ─────────────────────────────────────────────────────────────
// Contrat des routes (voir docs/ARCHITECTURE.md, sous-section « Backlinks et autorité de domaine »)
// ─────────────────────────────────────────────────────────────

/** `POST …/backlinks/releve` : corps `{ maxCostUsd, actualiser? }` ; réponse = résultat du relevé + aperçu à jour. */
export interface SurveyResponse extends SurveyResult {
  overview: BacklinksOverview;
}

/** Corps de `POST …/backlinks/releve` et de `POST …/backlinks/concurrents`. */
export interface LaunchBody {
  /** Coût que l'utilisateur a vu dans le devis ; si le devis recalculé le dépasse : 409 `cost_changed`. */
  maxCostUsd: number;
  /** true = ignorer le cache de 30 jours (coût plein). */
  actualiser?: boolean;
}

export const PAGE_SIZE_DEFAULT = 25;
export const PAGE_SIZE_MAX = 100;

export type DiffGenre = "liens" | "domaines";
export type DiffDirection = "nouveaux" | "perdus";

/** Paramètres de lecture paginée communs (`page` à partir de 1, `taille`, `q` = recherche texte, `ordre`). */
export type SortOrder = "asc" | "desc";
