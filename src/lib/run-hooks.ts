"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { isActive } from "@/lib/claude-run-events";
import type { SeoReport } from "@/lib/seo";
import type { RunDetailDto, RunDto, RunEventDto } from "@/lib/types";

export const runsKey = (projectId: string) => ["runs", projectId] as const;

/** Les derniers runs d'un projet : rafraîchis vite tant que l'un d'eux est actif. */
export function useRuns(projectId: string) {
  return useQuery({
    queryKey: runsKey(projectId),
    queryFn: () => api<RunDto[]>(`/api/projects/${projectId}/runs`),
    refetchInterval: (q) => (q.state.data?.some((r) => isActive(r.status)) ? 4_000 : 30_000),
  });
}

export function useInvalidateRuns() {
  const qc = useQueryClient();
  return (projectId: string) => void qc.invalidateQueries({ queryKey: runsKey(projectId) });
}

const FAST_MS = 1_500;
const RETRY_MS = 5_000;
/** Taille d'une page côté serveur : si on la reçoit pleine, il y en a sans doute d'autres, on rappelle tout de suite. */
const PAGE = 500;

export interface RunStream {
  run: RunDto | null;
  events: RunEventDto[];
  /** Analyse SEO terminée : le rapport de Claude. */
  report: SeoReport | null;
  /** Dernière erreur de lecture (réseau, session expirée) ; le suivi continue de réessayer. */
  error: string | null;
  notFound: boolean;
}

/**
 * Suit un run en direct : demande « les événements après N » toutes les 1,5 s tant que le run est actif,
 * et accumule les nouveaux. S'arrête de lui-même quand le run est terminé (et que tout est lu).
 */
export function useRunStream(id: string): RunStream {
  const [state, setState] = useState<RunStream>({ run: null, events: [], report: null, error: null, notFound: false });
  const lastSeq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    lastSeq.current = 0;

    const schedule = (ms: number | null) => {
      if (ms !== null && !cancelled) timer = setTimeout(() => void tick(), ms);
    };

    async function tick() {
      try {
        const d = await api<RunDetailDto>(`/api/runs/${id}?after=${lastSeq.current}`);
        if (cancelled) return;
        // Si le serveur a (re)numéroté autrement que prévu, on ne ré-ajoute jamais deux fois la même ligne.
        const fresh = d.events.filter((e) => e.seq > lastSeq.current);
        if (fresh.length) lastSeq.current = fresh[fresh.length - 1].seq;
        setState((prev) => ({ run: d.run, events: fresh.length ? [...prev.events, ...fresh] : prev.events, report: d.report ?? prev.report, error: null, notFound: false }));
        schedule(d.events.length >= PAGE ? 0 : isActive(d.run.status) ? FAST_MS : null);
      } catch (err) {
        if (cancelled) return;
        const status = (err as { status?: number }).status;
        setState((prev) => ({ ...prev, error: (err as Error).message, notFound: status === 404 }));
        schedule(status === 404 ? null : RETRY_MS);
      }
    }

    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id]);

  return state;
}
