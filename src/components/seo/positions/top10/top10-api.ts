/**
 * Appels des routes du top 10 (côté navigateur) :
 *   GET  /api/seo/<siteId>/positions/top10?motCleId&appareil&semaines -> { lecture }
 *   POST /api/seo/<siteId>/positions/top10 { motCleId, appareils?, confirmeUsd? } -> ResultatReleveTop10 (sans confirmeUsd : devis seul)
 *   GET|PUT /api/seo/<siteId>/positions/top10-reglage -> { reglage }
 * Les erreurs sont des JSON { error } en français (400/404/503), relayées par `ApiError.message`.
 */
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { ApiError, api } from "@/lib/api-client";
import type { RankDevice } from "@/lib/seo/rank-types";
import type { LectureTop10 } from "@/lib/seo/serp-historique/lecture";
import type { ResultatReleveTop10 } from "@/lib/seo/serp-historique/releve-maintenant";
import type { ModeTop10 } from "@/lib/seo/serp-historique/types";

export const TOP10_UNAVAILABLE_MESSAGE = "Le top 10 n'est pas encore disponible sur ce serveur.";
export const TOP10_GENERIC_ERROR_MESSAGE = "L'opération a échoué. Réessayez dans un instant.";

export interface ReglageTop10Dto {
  siteId: string;
  mode: ModeTop10;
  parDefaut: boolean;
}

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/positions`;

export function top10ErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 405) return TOP10_UNAVAILABLE_MESSAGE;
  return err instanceof Error && err.message ? plainServerMessage(err.message) : TOP10_GENERIC_ERROR_MESSAGE;
}

export async function fetchTop10(
  siteId: string,
  params: { motCleId: string; appareil: RankDevice; semaines: number },
  signal?: AbortSignal,
): Promise<LectureTop10> {
  const query = new URLSearchParams({ motCleId: params.motCleId, appareil: params.appareil, semaines: String(params.semaines) });
  const res = await api<{ lecture: LectureTop10 }>(`${base(siteId)}/top10?${query.toString()}`, { signal });
  return res.lecture;
}

/** Sans `confirmeUsd` : devis seul, rien n'est envoyé. Avec : lance si le montant est celui du devis. */
export function requestTop10Releve(
  siteId: string,
  body: { motCleId: string; appareils?: RankDevice[]; confirmeUsd?: number },
  signal?: AbortSignal,
): Promise<ResultatReleveTop10> {
  return api<ResultatReleveTop10>(`${base(siteId)}/top10`, { method: "POST", body, signal });
}

export async function fetchReglageTop10(siteId: string, signal?: AbortSignal): Promise<ReglageTop10Dto> {
  const res = await api<{ reglage: ReglageTop10Dto }>(`${base(siteId)}/top10-reglage`, { signal });
  return res.reglage;
}

export async function saveReglageTop10(siteId: string, mode: ModeTop10, signal?: AbortSignal): Promise<ReglageTop10Dto> {
  const res = await api<{ reglage: ReglageTop10Dto }>(`${base(siteId)}/top10-reglage`, { method: "PUT", body: { mode }, signal });
  return res.reglage;
}
