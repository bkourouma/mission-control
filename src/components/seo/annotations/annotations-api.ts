import { ApiError, api } from "@/lib/api-client";
import type { AnnotationScope, AnnotationType, ChartAnnotationDto } from "@/lib/seo/annotations/types";

/** Corps envoyé pour créer ou modifier une annotation (le serveur valide et renvoie un message français). */
export interface AnnotationBody {
  date: string;
  type: AnnotationType;
  label: string;
  url: string | null;
  scope: AnnotationScope;
}

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/annotations`;

export const createAnnotationRequest = (siteId: string, body: AnnotationBody) => api<ChartAnnotationDto>(base(siteId), { method: "POST", body });
export const updateAnnotationRequest = (siteId: string, id: string, body: AnnotationBody) => api<ChartAnnotationDto>(`${base(siteId)}/${encodeURIComponent(id)}`, { method: "PATCH", body });
export const deleteAnnotationRequest = (siteId: string, id: string) => api<{ id: string }>(`${base(siteId)}/${encodeURIComponent(id)}`, { method: "DELETE" });

export const ANNOTATION_ERROR_FALLBACK = "L'opération a échoué. Réessayez dans un instant.";

/** Message d'erreur lisible : celui du serveur (déjà en français), sinon un message général. */
export function annotationErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 405) return "Les annotations ne sont pas encore disponibles sur ce serveur.";
  return err instanceof Error && err.message ? err.message : ANNOTATION_ERROR_FALLBACK;
}
