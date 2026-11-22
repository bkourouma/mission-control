"use client";

import { AlertTriangle, CheckCircle2, Clock, Loader2, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDayFr } from "@/lib/seo/period";
import type { GscSyncState } from "@/lib/seo/gsc-queries-types";
import { cn } from "@/lib/utils";
import { describeSync, isSyncState, shouldPoll, syncErrorMessage, syncJustEnded, type SyncTone } from "./logic";

/** Intervalle entre deux interrogations de l'état de la collecte (la suivante part après la réponse : jamais de requêtes superposées). */
const POLL_MS = 5000;
/** Premier sondage après un lancement accepté : on veut voir « Collecte en cours » sans attendre 5 s. */
const FIRST_POLL_MS = 1500;
/** Après un lancement accepté, on surveille au plus 60 s même si l'état serveur n'indique pas encore « en cours ». */
const OPTIMISTIC_MS = 60_000;

const TONE: Record<SyncTone, { box: string; Icon: typeof Clock; icon: string }> = {
  running: { box: "border-border bg-muted/40", Icon: Loader2, icon: "animate-spin text-muted-foreground" },
  ok: { box: "border-border bg-card", Icon: CheckCircle2, icon: "text-ok" },
  error: { box: "border-urgent/40 bg-urgent/5", Icon: AlertTriangle, icon: "text-urgent" },
  idle: { box: "border-border bg-card", Icon: Clock, icon: "text-muted-foreground" },
};

interface LiveState {
  /** Objet reçu du serveur auquel cet état sondé se rattache : s'il change (rafraîchissement de la page), le sondé est abandonné. */
  base: GscSyncState;
  value: GscSyncState;
  nowIso: string;
}

/**
 * Bandeau d'état de la collecte Search Console : dernière réussite, collecte en cours, échec, relance.
 * Pendant une collecte, la route légère d'état est interrogée toutes les 5 s et le bandeau se met à jour localement ;
 * la page n'est rafraîchie qu'une seule fois, à la fin de la collecte.
 */
export function SyncBanner({ siteId, state, archived, nowIso }: { siteId: string; state: GscSyncState; archived: boolean; nowIso: string }) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [optimistic, setOptimistic] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState | null>(null);

  const current = live && live.base === state ? live : { base: state, value: state, nowIso };
  const model = useMemo(
    () => describeSync(current.value, { archived, nowIso: current.nowIso, formatDay: formatDayFr }),
    [current.value, current.nowIso, archived],
  );
  const polling = shouldPoll({ archived, running: current.value.running, optimistic });
  const busy = sending || optimistic || model.polling;

  const wasRunning = useRef(state.running);
  const initialLatestId = useRef<string | null>(state.latest?.id ?? null);
  const stateRef = useRef(state);

  // Nouvel état reçu du serveur (après le rafraîchissement de fin de collecte) : on repart de lui.
  useEffect(() => {
    stateRef.current = state;
    wasRunning.current = state.running;
    initialLatestId.current = state.latest?.id ?? null;
  }, [state]);

  useEffect(() => {
    if (!polling) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (!document.hidden) {
        try {
          const res = await fetch(`/api/seo/${encodeURIComponent(siteId)}/search-console/sync`, {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          });
          const body: unknown = res.ok ? await res.json().catch(() => null) : null;
          if (controller.signal.aborted) return;
          if (isSyncState(body)) {
            const ended = syncJustEnded({ wasRunning: wasRunning.current, initialLatestId: initialLatestId.current, next: body });
            wasRunning.current = body.running;
            setLive({ base: stateRef.current, value: body, nowIso: new Date().toISOString() });
            if (ended) {
              // Fin de collecte : un seul rafraîchissement pour recharger les chiffres ; le sondage s'arrête de lui-même.
              setOptimistic(false);
              router.refresh();
              return;
            }
          }
        } catch {
          // Erreur réseau transitoire (ou sondage interrompu) : on réessaie au prochain passage.
          if (controller.signal.aborted) return;
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(tick, POLL_MS);
    };

    timer = setTimeout(tick, optimistic && !current.value.running ? FIRST_POLL_MS : POLL_MS);
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
    // Seul le démarrage ou l'arrêt du sondage (`polling`) relance cet effet : l'état courant passe par des références.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polling, siteId, router]);

  useEffect(() => {
    if (!optimistic) return;
    const timer = setTimeout(() => setOptimistic(false), OPTIMISTIC_MS);
    return () => clearTimeout(timer);
  }, [optimistic]);

  async function relaunch() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/seo/${encodeURIComponent(siteId)}/search-console/sync`, { method: "POST" });
      const body: unknown = await res.json().catch(() => null);
      if (res.status === 202 || res.ok) {
        // Le sondage repart de la dernière collecte connue : une nouvelle collecte terminée sera reconnue.
        initialLatestId.current = current.value.latest?.id ?? null;
        wasRunning.current = false;
        setOptimistic(true);
      } else {
        setError(syncErrorMessage(res.status, body));
      }
    } catch {
      setError("Impossible de joindre le serveur. Vérifiez votre connexion puis réessayez.");
    } finally {
      setSending(false);
    }
  }

  const { box, Icon, icon } = TONE[model.tone];

  return (
    <section aria-label="État de la collecte Search Console" className={cn("flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-start sm:justify-between sm:p-4", box)}>
      <div className="flex min-w-0 gap-3" role="status" aria-live="polite">
        <Icon className={cn("mt-0.5 size-4 shrink-0", icon)} aria-hidden />
        <div className="min-w-0 space-y-0.5 text-sm">
          <p className="font-medium text-balance">{model.title}</p>
          {model.lines.map((line) => (
            <p key={line} className="text-xs text-muted-foreground">
              {line}
            </p>
          ))}
          {error ? (
            <p role="alert" className="pt-1 text-xs font-medium text-urgent">
              {error}
            </p>
          ) : null}
        </div>
      </div>
      {model.canRetry ? (
        <Button type="button" variant="outline" size="sm" onClick={relaunch} disabled={busy} className="shrink-0 self-start pointer-coarse:min-h-10">
          <RefreshCw className={cn(busy && "animate-spin")} aria-hidden />
          {sending ? "Envoi…" : busy ? "Collecte en cours" : "Relancer la collecte"}
        </Button>
      ) : null}
    </section>
  );
}
