/**
 * Types JSON de la boîte de réception du superviseur SEO (écran `/seo/superviseur` et routes
 * `/api/seo/superviseur/**`). PUR : aucun import de Prisma ni de Node, utilisable côté navigateur.
 * Les dates circulent en texte ISO.
 */
import type { BlockerItem, PublicationBlockersReport } from "@/lib/seo/publication/types";
import type {
  ActionRunStatus,
  PassTrigger,
  Recommendation,
  RecommendationKind,
  RecommendationPriority,
  RecommendationSource,
  RecommendationStatus,
} from "@/lib/seo/superviseur/types";

export type RecommendationKindT = RecommendationKind;

/** Site tel que l'écran l'affiche à côté d'une recommandation. */
export interface SiteRefDto {
  id: string;
  name: string;
  domain: string;
  archived: boolean;
}

/** Une recommandation en JSON (dates en texte ISO) avec le site qui la porte. */
export type RecommendationDto = Omit<Recommendation, "firstSeenAt" | "lastSeenAt" | "decidedAt" | "createdAt" | "updatedAt"> & {
  firstSeenAt: string;
  lastSeenAt: string;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  site: SiteRefDto | null;
  /** État du garde-fou technique avant fusion (PR de code ciblant une page) ; absent si non applicable. */
  publicationGate?: PublicationBlockersReport | null;
  /** Problèmes bloquants techniques ouverts avant fusion (raccourci de `publicationGate.blockers`). */
  publicationBlockers?: BlockerItem[];
  /** Avertissements techniques ouverts avant fusion (raccourci de `publicationGate.warnings`). */
  publicationWarnings?: BlockerItem[];
};

/** Une exécution (SeoActionRun) en JSON. */
export interface ActionRunDto {
  id: string;
  recommendationId: string;
  kind: RecommendationKind;
  status: ActionRunStatus;
  startedAt: string;
  finishedAt: string | null;
  log: string;
  costUsd: number | null;
}

/** Un passage du superviseur (SeoSupervisorPass) en JSON. `errors` : une erreur par ligne. */
export interface PassDto {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  sitesChecked: number;
  newRecommendations: number;
  updatedRecommendations: number;
  errors: string;
  trigger: PassTrigger;
}

/** Réponse de `GET /api/seo/superviseur/recommandations`. */
export interface RecommendationListDto {
  items: RecommendationDto[];
  /** Nombre de lignes correspondant aux filtres, avant pagination. */
  total: number;
  limit: number;
  offset: number;
  /** Nombre de recommandations par statut, pour les sites demandés (indépendant des autres filtres). */
  counts: Record<RecommendationStatus, number>;
  /** Tous les sites (pour le filtre « site »), archivés compris. */
  sites: SiteRefDto[];
}

/** Réponse de `GET /api/seo/superviseur/recommandations/[id]`. */
export interface RecommendationDetailDto {
  recommendation: RecommendationDto;
  runs: ActionRunDto[];
  /** Qui a fusionné la pull request et quand ; null tant que la pull request n'est pas fusionnée (ou sans pull request). */
  fusion: FusionDto | null;
}

/** Auteur et date de la fusion d'une pull request (types purs : pas d'import du module serveur). */
export interface FusionDto {
  origine: "AUTOPILOTE" | "CHAT" | "GITHUB" | "INCONNUE";
  /** Phrase française prête à afficher (contient déjà le login pour une fusion à la main). */
  libelle: string;
  login: string | null;
  /** Date de fusion (ISO) ; null si elle n'est pas encore connue. */
  le: string | null;
  commit: string | null;
}

/** Réponse de `POST …/[id]/rejeter` et `POST …/[id]/rouvrir`. */
export interface RecommendationChangeDto {
  recommendation: RecommendationDto;
}

/** Réponse de `GET /api/seo/superviseur/passage` (lot 1). */
export interface PassStatusDto {
  last: PassDto | null;
  /** Passage en cours : seulement son identifiant et son début. */
  running: { id: string; startedAt: string } | null;
}

/** Réponse de `POST …/[id]/appliquer` (lot 3). */
export interface ApplyResultDto {
  ok: boolean;
  /** Statut de la recommandation après l'appel (IN_PROGRESS, DONE, FAILED, PR_OPEN…). */
  status: RecommendationStatus;
  actionRunId?: string | null;
  /** Recommandation à jour ; en cas d'échec (FAILED), `lastError` dit pourquoi. */
  recommendation?: RecommendationDto;
}

/** Réponse de `POST …/[id]/fait` (lot 3). */
export interface MarkDoneResultDto {
  ok: boolean;
  status?: RecommendationStatus;
  recommendation?: RecommendationDto;
}

/** Codes d'erreur de `appliquer` et `fait` (corps `{ ok: false, error, code, actionRunId }`). */
export type ApplyErrorCode = "INTROUVABLE" | "DEJA_EN_COURS" | "STATUT_REFUSE" | "PREREQUIS_MANQUANT" | "PLAFOND_ATTEINT" | "TYPE_REFUSE" | "INVALIDE";

// ── Création manuelle de tâches de blog (mot-clé) ────────────

export interface BlogSiteKeywordDto {
  id: string;
  query: string;
  status: string;
}

export interface BlogSiteOptionDto {
  id: string;
  name: string;
  domain: string;
  blogFormat: "MDX" | "CODE_LIB" | "WORDPRESS_OR_CODE";
  blogFilePath: string;
  defaultKeywords: string[];
  trackedKeywords: string[];
  keywords: BlogSiteKeywordDto[];
}

export interface BlogSitesResponseDto {
  sites: BlogSiteOptionDto[];
}

export interface CreateBlogTasksRequestDto {
  siteIds: string[];
  keywords: string[];
  autoApply?: boolean;
}

export interface CreatedBlogTaskItemDto {
  siteId: string;
  keyword: string;
  recommendation: RecommendationDto;
  appliedResult?: ApplyResultDto | null;
}

export interface CreateBlogTasksResponseDto {
  created: CreatedBlogTaskItemDto[];
  count: number;
}

// ── Filtres de l'écran ───────────────────────────────────────

export type StageId = "decide" | "running" | "ready" | "done" | "closed";

/** Filtres de l'écran. Chaîne vide = pas de filtre. `stage` regroupe plusieurs statuts ; `status` en désigne un seul (prioritaire). */
export interface InboxFilters {
  site: string;
  stage: StageId | "";
  status: RecommendationStatus | "";
  priority: RecommendationPriority | "";
  kind: RecommendationKind | "";
  source: RecommendationSource | "";
  q: string;
}
