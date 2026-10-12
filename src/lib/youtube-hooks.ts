"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { YtRange } from "@/lib/youtube/core";
import type { BreakdownsDto, ChannelDetailDto, CommentDto, IdeaDto, VideoDetailDto, YoutubeOverviewDto } from "@/lib/youtube/dto";

/** Les chiffres YouTube bougent lentement (relevés horaires, statistiques quotidiennes) : 2 minutes suffisent. */
const REFRESH_MS = 2 * 60_000;

export const YT_KEY = ["youtube"] as const;

export function useYoutubeOverview() {
  return useQuery({ queryKey: [...YT_KEY, "overview"], queryFn: () => api<YoutubeOverviewDto>("/api/youtube"), refetchInterval: REFRESH_MS });
}

export function useChannelDetail(id: string, range: YtRange) {
  return useQuery({
    queryKey: [...YT_KEY, "channel", id, range],
    queryFn: () => api<ChannelDetailDto>(`/api/youtube/channels/${id}?range=${range}`),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}

/** Lu dans YouTube Analytics à la demande : pas de nouvel essai automatique (un refus de Google ne se règle pas en réessayant). */
export function useBreakdowns(id: string, range: YtRange, enabled: boolean) {
  return useQuery({
    queryKey: [...YT_KEY, "breakdowns", id, range],
    queryFn: () => api<{ breakdowns: BreakdownsDto | null }>(`/api/youtube/channels/${id}/breakdowns?range=${range}`),
    enabled,
    staleTime: 10 * 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useComments(id: string, enabled: boolean) {
  return useQuery({ queryKey: [...YT_KEY, "comments", id], queryFn: () => api<{ comments: CommentDto[] }>(`/api/youtube/channels/${id}/comments`), enabled, staleTime: 5 * 60_000, retry: false });
}

export function useVideoDetail(videoId: string) {
  return useQuery({ queryKey: [...YT_KEY, "video", videoId], queryFn: () => api<VideoDetailDto>(`/api/youtube/videos/${videoId}`), refetchInterval: REFRESH_MS, retry: false });
}

export function useIdeas(status: IdeaDto["status"], channel?: string) {
  return useQuery({
    queryKey: [...YT_KEY, "ideas", status, channel ?? ""],
    queryFn: () => api<{ ideas: IdeaDto[] }>(`/api/youtube/ideas?status=${status}${channel ? `&channel=${channel}` : ""}`),
    placeholderData: keepPreviousData,
  });
}

/** À appeler après toute modification (chaîne ajoutée, idée traitée, vidéo annotée…). */
export function useInvalidateYoutube() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: YT_KEY });
}
