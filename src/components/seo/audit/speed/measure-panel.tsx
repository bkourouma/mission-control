"use client";

import { CircleAlert, Gauge, Info, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { plainSpeedMessage } from "./speed-logic";
import { useMeasureRun } from "./use-measure-run";
import type { RunMessage } from "./use-measure-run";


/** Message d'état : `role="alert"` pour une erreur ou un avertissement, `role="status"` sinon. */
export function RunMessageView({ message }: { message: RunMessage }) {
  const alerte = message.tone === "error" || message.tone === "warning";
  const Icone = alerte ? CircleAlert : Info;
  return (
    <p
      role={alerte ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 text-sm",
        message.tone === "error" && "text-destructive",
        message.tone === "warning" && "text-high",
        message.tone === "success" && "text-foreground",
        message.tone === "info" && "text-muted-foreground",
      )}
    >
      <Icone className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{plainSpeedMessage(message.text)}</span>
    </p>
  );
}

function formatLast(iso: string | null): string {
  if (!iso) return "Aucune mesure pour l'instant";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Aucune mesure pour l'instant";
  return `Dernière mesure : ${new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" }).format(d)}`;
}

export function SpeedMeasurePanel({
  siteId,
  initialRunning,
  lastMeasuredAt,
  archived = false,
}: {
  siteId: string;
  initialRunning: boolean;
  lastMeasuredAt: string | null;
  archived?: boolean;
}) {
  const run = useMeasureRun(siteId, initialRunning);
  const occupe = run.running || run.busy;
  // Sans clé, PageSpeed répond quand même (quota réduit) : la clé absente ne bloque pas le bouton (elle est signalée à part).

  return (
    <section aria-label="Mesure de la vitesse" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <Gauge className="size-4 shrink-0" aria-hidden />
          <span suppressHydrationWarning>{formatLast(lastMeasuredAt)}</span>
        </p>
        <Button type="button" className="w-full sm:w-auto" disabled={archived || occupe} aria-busy={occupe} onClick={() => void run.start()}>
          {occupe ? (
            <>
              <Loader2 className="animate-spin" aria-hidden />
              {run.running ? "Mesure en cours…" : "Lancement…"}
            </>
          ) : (
            "Mesurer maintenant"
          )}
        </Button>
      </div>
      {archived && <p className="text-sm text-muted-foreground">Ce site est archivé : les mesures sont désactivées.</p>}
      {run.message && <RunMessageView message={run.message} />}
    </section>
  );
}
