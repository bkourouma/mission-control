"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ProjectDetailDto, ProjectSummaryDto } from "@/lib/types";

export const PROJECTS_KEY = ["projects"] as const;
export const projectKey = (id: string) => ["project", id] as const;

/** Vue d'ensemble de tous les projets. */
export function useProjects() {
  return useQuery({ queryKey: PROJECTS_KEY, queryFn: () => api<ProjectSummaryDto[]>("/api/projects"), refetchInterval: 30_000 });
}

/** Un projet et ses cartes. Rafraîchi régulièrement (une tâche peut être créée depuis un email dans un autre onglet). */
export function useProject(id: string) {
  return useQuery({ queryKey: projectKey(id), queryFn: () => api<ProjectDetailDto>(`/api/projects/${id}`), refetchInterval: 30_000 });
}

/** À appeler après toute modification de projet ou de carte. */
export function useInvalidateProjects() {
  const qc = useQueryClient();
  return (projectId?: string) => {
    void qc.invalidateQueries({ queryKey: PROJECTS_KEY });
    if (projectId) void qc.invalidateQueries({ queryKey: projectKey(projectId) });
  };
}

export const PROJECT_COLORS = ["#6366f1", "#22c55e", "#f59e0b", "#ec4899", "#06b6d4", "#a855f7", "#ef4444", "#84cc16"];
