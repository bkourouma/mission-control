/**
 * Appels de la boîte de réception du superviseur (navigateur). Les échecs sont des `ApiError` (`@/lib/api-client`) :
 * `status` 404 = route absente ou recommandation introuvable, 409 = conflit (statut changé, passage déjà en cours).
 */
import { api } from "@/lib/api-client";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";
import type { InboxFilters } from "./types";
import type {
  ApplyResultDto,
  BlogSitesResponseDto,
  CreateBlogTasksRequestDto,
  CreateBlogTasksResponseDto,
  MarkDoneResultDto,
  PassStatusDto,
  RecommendationChangeDto,
  RecommendationDetailDto,
  RecommendationListDto,
} from "./types";
import { listQuery } from "./logic";

const BASE = "/api/seo/superviseur";
const enc = encodeURIComponent;

export const fetchRecommendations = (filters: InboxFilters, page: { limit: number; offset: number }) =>
  api<RecommendationListDto>(`${BASE}/recommandations?${listQuery(filters, page)}`);

export const fetchRecommendation = (id: string) => api<RecommendationDetailDto>(`${BASE}/recommandations/${enc(id)}`);

/** Rejette une recommandation ; le motif (facultatif) n'est envoyé que s'il n'est pas vide après suppression des blancs de bord. */
export const dismissRecommendationApi = (id: string, reason?: string) => {
  const motif = reason?.trim();
  return api<RecommendationChangeDto>(`${BASE}/recommandations/${enc(id)}/rejeter`, { method: "POST", body: motif ? { motif } : {} });
};

export const reopenRecommendationApi = (id: string) =>
  api<RecommendationChangeDto>(`${BASE}/recommandations/${enc(id)}/rouvrir`, { method: "POST", body: {} });

/** Lot 3. */
export const applyRecommendationApi = (id: string) =>
  api<ApplyResultDto>(`${BASE}/recommandations/${enc(id)}/appliquer`, { method: "POST", body: {} });

/** Lot 3 : marque comme faite une action manuelle, brouillon WordPress ou action automatique. */
export const markDoneApi = (id: string) =>
  api<MarkDoneResultDto>(`${BASE}/recommandations/${enc(id)}/fait`, { method: "POST", body: {} });

/** Lot 1 : état du dernier passage et du passage en cours. */
export const fetchPassStatus = () => api<PassStatusDto>(`${BASE}/passage`);

/** Lot 1 : lance un passage (409 si un passage tourne déjà). */
export const launchPass = (body: { relaunchAudits?: boolean; siteIds?: string[] }) =>
  api<{ passId: string }>(`${BASE}/passage`, { method: "POST", body });

/** Sites disposant d'un profil de blog valide et leurs mots-clés suivis. */
export const fetchBlogSites = () => api<BlogSitesResponseDto>(`${BASE}/blog`);

/** Crée une ou plusieurs recommandations de blog dans le superviseur à partir de mots-clés. */
export const createBlogTasks = (body: CreateBlogTasksRequestDto) =>
  api<CreateBlogTasksResponseDto>(`${BASE}/blog`, { method: "POST", body });

/** Pourquoi les recommandations approuvées n'avancent pas (plafonds, abonnement, dépôt occupé...). */
export const fetchAttente = () => api<AttenteDto>(`${BASE}/attente`);
