"use client";

import { Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { PageOriginalityScan } from "@/lib/seo/page-originality/types";
import { progressText, scanProgressPercent } from "./logic";

/** Suivi d'une analyse en cours : barre de progression accessible et bouton d'annulation. */
export function ProgressPanel({ scan, cancelling, onCancel }: { scan: PageOriginalityScan; cancelling: boolean; onCancel: () => void }) {
  const percent = scanProgressPercent(scan);
  const text = progressText(scan);
  const [confirming, setConfirming] = useState(false);
  return (
    <section aria-labelledby="progress-title" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 id="progress-title" className="flex items-center gap-2 text-base font-semibold">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Analyse en cours
      </h2>
      <div
        role="progressbar"
        aria-label="Progression de l'analyse"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent} %, ${text}`}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">
        {text} ({percent} %)
      </p>
      {confirming && !cancelling ? (
        <div role="alertdialog" aria-label="Confirmer l'annulation" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
          <p className="text-sm">Annuler l&apos;analyse en cours ? Les pages déjà notées sont conservées, les autres ne seront pas analysées.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" onClick={() => { setConfirming(false); onCancel(); }}>
              Oui, annuler l&apos;analyse
            </Button>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              Continuer l&apos;analyse
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" onClick={() => setConfirming(true)} disabled={cancelling} className="w-full sm:w-auto">
          <XCircle className="size-4" aria-hidden /> {cancelling ? "Annulation…" : "Annuler l'analyse"}
        </Button>
      )}
    </section>
  );
}
