"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { elapsedLabel, progressPercent, progressText, RUN_STATUS_LABEL } from "./run-progress-logic";
import type { RunProgressView } from "./types";

/**
 * État « audit en cours » : statut, barre de progression, pages explorées, durée écoulée, bouton « Annuler » optionnel.
 * La durée se rafraîchit chaque seconde ; `now` (ms ou date) fige l'horloge (tests, captures).
 * `onCancel` peut renvoyer une promesse : le bouton reste désactivé jusqu'à sa résolution, ou tant que `canceling` est vrai.
 */
export function RunProgress({
  run,
  onCancel,
  canceling,
  now,
  className,
}: {
  run: RunProgressView;
  onCancel?: () => void | Promise<void>;
  canceling?: boolean;
  now?: Date | number;
  className?: string;
}) {
  const [tick, setTick] = useState<number>(() => Date.now());
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (now !== undefined) return;
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [now]);

  const horloge = now ?? tick;
  const queued = run.status === "QUEUED";
  const percent = progressPercent(run.pagesCrawled, run.pagesDiscovered, run.maxPages);
  const busy = pending || canceling === true;

  async function annuler() {
    if (!onCancel || busy) return;
    setPending(true);
    try {
      await onCancel();
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-label="Progression de l'audit"
      className={cn("rounded-xl border border-border bg-card p-4", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm font-medium">
          <span className={cn("size-2 rounded-full bg-info", !queued && "animate-pulse")} aria-hidden />
          {RUN_STATUS_LABEL[run.status]}
        </p>
        {onCancel && (
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" onClick={annuler} disabled={busy}>
            {busy ? "Annulation…" : "Annuler"}
          </Button>
        )}
      </div>

      <div
        role="progressbar"
        aria-label="Pages explorées"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-info transition-[width]" style={{ width: `${percent}%` }} />
      </div>

      <p role="status" aria-live="polite" className="mt-2 text-sm">
        {queued ? "L'exploration n'a pas encore démarré." : progressText(run.pagesCrawled, run.pagesDiscovered, run.maxPages)}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {queued ? "En file depuis " : "Durée écoulée : "}
        <span suppressHydrationWarning className="tabular-nums">
          {elapsedLabel(queued ? run.queuedAt : run.startedAt, horloge)}
        </span>
      </p>
    </section>
  );
}
