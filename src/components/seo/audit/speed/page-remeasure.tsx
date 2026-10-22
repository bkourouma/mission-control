"use client";

import { Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RunMessageView } from "./measure-panel";
import { useMeasureRun } from "./use-measure-run";

export function PageRemeasure({
  siteId,
  url,
  durableFailure,
  archived = false,
  initialRunning = false,
}: {
  siteId: string;
  url: string;
  durableFailure: boolean;
  archived?: boolean;
  initialRunning?: boolean;
}) {
  const run = useMeasureRun(siteId, initialRunning);
  const occupe = run.running || run.busy;
  const disabled = archived || occupe;
  // Le forçage n'apparaît qu'après avoir appris que la page est déjà mesurée aujourd'hui (et jamais en cas d'échec durable).
  const canForce = !durableFailure && run.outcome?.kind === "nothing";

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {durableFailure && (
        <div role="note" className="flex items-start gap-2 rounded-lg border border-high/40 bg-high/10 px-3 py-2 text-sm text-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-high" aria-hidden />
          <p>
            Cette page échoue depuis plusieurs jours. Vérifiez que l&apos;adresse existe encore, ou retirez-la des pages de vitesse dans les Paramètres du site (section Audit).
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant={durableFailure ? "outline" : "default"}
          size={durableFailure ? "sm" : "default"}
          className={durableFailure ? undefined : "w-full sm:w-auto"}
          disabled={disabled}
          aria-busy={occupe}
          onClick={() => void run.start({ url })}
        >
          {occupe ? (
            <>
              <Loader2 className="animate-spin" aria-hidden />
              {run.running ? "Mesure en cours…" : "Lancement…"}
            </>
          ) : (
            "Réessayer"
          )}
        </Button>
      </div>
      {run.message && <RunMessageView message={run.message} />}
      {canForce && (
        <div className="flex min-w-0 flex-col gap-2">
          <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={disabled} onClick={() => void run.start({ url, force: true })}>
            Forcer une nouvelle mesure
          </Button>
          <p className="text-xs text-muted-foreground">
            Limité à 10 par jour pour ce site.
            {run.forceLimit ? ` ${run.forceLimit.used} sur ${run.forceLimit.max} utilisées aujourd'hui.` : ""}
          </p>
        </div>
      )}
    </div>
  );
}
