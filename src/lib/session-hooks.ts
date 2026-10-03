"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import type { RunEventDto, SessionDetailDto, SessionDto, SessionsListDto } from "@/lib/types";

export const sessionsKey = ["sessions"] as const;

/** Les sessions du PC et du cloud : l'agent rapporte toutes les quelques secondes, la liste se relit à ce rythme. */
export function useSessions() {
  return useQuery({ queryKey: sessionsKey, queryFn: () => api<SessionsListDto>("/api/sessions"), refetchInterval: 5_000 });
}

const FAST_MS = 1_500;
const IDLE_MS = 4_000;
const SLOW_MS = 10_000;
const RETRY_MS = 5_000;
/** Taille d'une page côté serveur : reçue pleine, il y en a sans doute d'autres, on rappelle tout de suite. */
const PAGE = 500;

export interface SessionStream {
  session: SessionDto | null;
  events: RunEventDto[];
  /** Dernière erreur de lecture (réseau, session expirée) ; le suivi continue de réessayer. */
  error: string | null;
  notFound: boolean;
}

/** Délai avant la prochaine lecture : vite quand Claude travaille, lentement sinon ; plus du tout quand la session est fermée et lue. */
function nextDelay(d: SessionDetailDto): number | null {
  if (d.events.length >= PAGE) return 0;
  switch (d.session.localState) {
    case "WORKING":
      return FAST_MS;
    case "IDLE":
      return IDLE_MS;
    case "OFFLINE":
      return SLOW_MS;
    default:
      return null;
  }
}

/** Suit une session du PC en direct, comme useRunStream : « les événements après N », jamais l'historique relu. */
export function useSessionStream(id: string): SessionStream {
  const [state, setState] = useState<SessionStream>({ session: null, events: [], error: null, notFound: false });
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
        const d = await api<SessionDetailDto>(`/api/sessions/${id}?after=${lastSeq.current}`);
        if (cancelled) return;
        const fresh = d.events.filter((e) => e.seq > lastSeq.current);
        if (fresh.length) lastSeq.current = fresh[fresh.length - 1].seq;
        setState((prev) => ({ session: d.session, events: fresh.length ? [...prev.events, ...fresh] : prev.events, error: null, notFound: false }));
        schedule(nextDelay(d));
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
