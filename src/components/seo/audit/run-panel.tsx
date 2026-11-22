"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, CircleAlert, Loader2, Play, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { cancelAuditRun, getAuditRun, listAuditRuns, startAuditRun } from "./api";
import type { AuditRunApi } from "./api";
import { RunProgress } from "./run-progress";
import {
  endToast,
  lastFailureView,
  MESSAGE_ALREADY_RUNNING,
  MESSAGE_ARCHIVED,
  MESSAGE_STARTED,
  MESSAGE_WATCH_TIMEOUT,
  pollDecision,
  RUN_POLL_MS,
  RUN_WATCH_MAX_MS,
  startButtonState,
  TRUNCATED_HELP,
  truncatedNote,
} from "./run-panel-logic";
import { activeRun as findActiveRun, isRunActive, startPoller, toRunProgressView } from "./runs-logic";

type Feedback = { tone: "success" | "info" | "error"; text: string };

/**
 * Carte « Audit technique » : bouton « Lancer un audit », suivi de l'audit actif (interrogé toutes les 3 s, arrêt de sécurité à 2 h),
 * annulation, planification, dernier échec et pages dont le HTML a été tronqué.
 */
export function AuditRunPanel({
  siteId,
  archived,
  activeRun,
  lastRun,
  scheduleText,
  truncatedPages,
}: {
  siteId: string;
  archived: boolean;
  activeRun: AuditRunApi | null;
  lastRun: AuditRunApi | null;
  scheduleText: string | null;
  truncatedPages: number;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState<AuditRunApi | null>(activeRun && isRunActive(activeRun.status) ? activeRun : null);
  const [finished, setFinished] = useState<AuditRunApi | null>(null);
  const [starting, setStarting] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Props qui changent après un router.refresh() : on adapte l'état pendant le rendu (sans effet).
  const [vuActive, setVuActive] = useState(activeRun);
  if (vuActive !== activeRun) {
    setVuActive(activeRun);
    if (activeRun && isRunActive(activeRun.status)) setCurrent(activeRun);
  }
  const [vuLast, setVuLast] = useState(lastRun);
  if (vuLast !== lastRun) {
    setVuLast(lastRun);
    setFinished(null);
  }

  /** Fin d'audit : notification, mémorisation du résultat, rechargement des données de la page. */
  const handleEnd = useCallback(
    (run: AuditRunApi) => {
      const t = endToast(run);
      if (t) {
        if (t.kind === "success") toast.success(t.text);
        else if (t.kind === "error") toast.error(t.text);
        else toast(t.text);
      }
      setCurrent(null);
      setFinished(run);
      router.refresh();
    },
    [router],
  );

  const runId = current?.id ?? null;
  useEffect(() => {
    if (!runId) return;
    return startPoller({
      intervalMs: RUN_POLL_MS,
      maxMs: RUN_WATCH_MAX_MS,
      step: async () => {
        const run = await getAuditRun(siteId, runId);
        if (!mounted.current) return "stop";
        if (pollDecision(run) === "stop") {
          handleEnd(run);
          return "stop";
        }
        setCurrent(run);
        return "continue";
      },
      onTimeout: () => {
        if (mounted.current) setFeedback({ tone: "info", text: MESSAGE_WATCH_TIMEOUT });
      },
    });
  }, [siteId, runId, handleEnd]);

  async function lancer() {
    if (starting) return;
    setStarting(true);
    setFeedback(null);
    try {
      const outcome = await startAuditRun(siteId);
      if (!mounted.current) return;
      if (outcome.kind === "started") {
        setFinished(null);
        setCurrent(outcome.run);
        setFeedback({ tone: "success", text: MESSAGE_STARTED });
      } else if (outcome.kind === "already-running") {
        setFeedback({ tone: "info", text: MESSAGE_ALREADY_RUNNING });
        try {
          const enCours = findActiveRun(await listAuditRuns(siteId, 1));
          if (mounted.current && enCours) setCurrent(enCours);
        } catch {
          /* le suivi reprendra au prochain rechargement */
        }
      } else if (outcome.kind === "archived") {
        setFeedback({ tone: "error", text: outcome.message || MESSAGE_ARCHIVED });
      } else {
        setFeedback({ tone: "error", text: outcome.message });
      }
    } finally {
      if (mounted.current) setStarting(false);
    }
  }

  async function annuler() {
    if (!current || canceling) return;
    setCanceling(true);
    try {
      const run = await cancelAuditRun(siteId, current.id);
      if (!mounted.current) return;
      if (isRunActive(run.status)) setCurrent(run);
      else handleEnd(run);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "L'annulation a échoué. Réessayez dans un instant.");
    } finally {
      if (mounted.current) setCanceling(false);
    }
  }

  const active = current !== null && isRunActive(current.status);
  const button = startButtonState({ archived, active, starting });
  const progress = current ? toRunProgressView(current) : null;
  const failure = lastFailureView(finished ?? lastRun);
  const truncated = truncatedNote(truncatedPages);

  return (
    <section aria-label="Lancer un audit" className="relative rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">Audit technique</h2>
          {scheduleText && (
            <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
              <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{scheduleText}</span>
            </p>
          )}
        </div>
        <Button type="button" className="pointer-coarse:min-h-10" onClick={lancer} disabled={button.disabled} aria-busy={starting || undefined}>
          {starting ? <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden /> : <Play data-icon="inline-start" aria-hidden />}
          {button.label}
        </Button>
      </div>

      {button.hint && <p className="mt-2 text-sm text-muted-foreground">{button.hint}</p>}

      {feedback && (
        <p
          role={feedback.tone === "error" ? "alert" : "status"}
          className={cn("mt-2 text-sm", feedback.tone === "error" ? "text-urgent" : feedback.tone === "success" ? "text-ok" : "text-muted-foreground")}
        >
          {feedback.text}
        </p>
      )}

      {progress && <RunProgress run={progress} onCancel={annuler} canceling={canceling} className="mt-3" />}

      {failure && !active && (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-urgent/40 bg-urgent/10 p-3 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">Le dernier audit a échoué{failure.dateText ? ` (${failure.dateText})` : ""}</p>
            <p className="mt-0.5 break-words text-muted-foreground">{failure.error}</p>
          </div>
        </div>
      )}

      {truncated && (
        <p className="mt-3 flex items-start gap-1.5 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-high" aria-hidden />
          <span>
            {truncated} <InfoTip label="pages tronquées" text={TRUNCATED_HELP} />
          </span>
        </p>
      )}
    </section>
  );
}
