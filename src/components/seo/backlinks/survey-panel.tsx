"use client";

/** Panneau de relevé : devis ligne par ligne, total, plafond, case d'actualisation, confirmation explicite du coût. */
import { Loader2, Play } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatCount } from "@/components/seo/ui/format";
import { formatUsd } from "@/lib/seo/backlinks/cost";
import type { LaunchBody, SurveyQuote } from "@/lib/seo/backlinks/types";
import { cn } from "@/lib/utils";
import { confirmationText, formatDay, panelState } from "./screen-logic";

export function SurveyPanel({
  quote,
  configured,
  paused,
  launching,
  onLaunch,
}: {
  quote: SurveyQuote;
  configured: boolean;
  paused: boolean;
  launching: boolean;
  onLaunch: (body: LaunchBody) => void;
}) {
  const [actualiser, setActualiser] = useState(false);
  /** Montant vu par l'utilisateur au moment où il a demandé le relevé ; non nul = confirmation affichée. */
  const [pending, setPending] = useState<{ maxCostUsd: number; actualiser: boolean; free: boolean } | null>(null);
  const checkId = useId();
  const state = panelState({ quote, actualiser, configured, paused, launching });
  const shown = state.quote;

  function ask() {
    if (state.disabled) return;
    setPending({ maxCostUsd: state.maxCostUsd, actualiser, free: state.free });
  }

  function confirm() {
    if (!pending || launching) return;
    const body: LaunchBody = { maxCostUsd: pending.maxCostUsd, ...(pending.actualiser ? { actualiser: true } : {}) };
    setPending(null);
    onLaunch(body);
  }

  // Le devis a changé depuis la demande (relecture) : la confirmation ne vaut plus, on la redemande.
  const stale = pending !== null && (pending.maxCostUsd !== state.maxCostUsd || pending.actualiser !== actualiser);

  return (
    <section aria-label="Relevé de backlinks" aria-busy={launching} className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Lancer un relevé</h2>
        <p className="mt-1 text-sm text-muted-foreground">Voici ce que le relevé va demander à DataForSEO et ce qu’il coûtera.</p>
      </div>

      <ul className="divide-y divide-border rounded-lg border border-border text-sm" aria-label="Détail du devis">
        {shown.lines.map((l) => (
          <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <div className="min-w-0">
              <p className="font-medium">{l.label}</p>
              <p className="text-xs text-muted-foreground">
                {l.rows > 0 ? `${formatCount(l.rows)} éléments au plus` : "Totaux et autorité"}
                {l.cached ? ` · en cache depuis le ${formatDay(l.cachedAt)}` : ""}
              </p>
            </div>
            <p className={cn("shrink-0 tabular-nums", l.cached ? "text-ok" : "text-foreground")}>{l.cached ? "Gratuit (en cache)" : formatUsd(l.estimateUsd)}</p>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-3 bg-muted/40 px-3 py-2 font-medium">
          <span>Total à payer</span>
          <span className="tabular-nums">{formatUsd(shown.payableUsd)}</span>
        </li>
      </ul>
      <p className="text-xs text-muted-foreground">Reste du plafond mensuel : {formatUsd(shown.remainingUsd)}.</p>

      <div className="flex items-start gap-2">
        <input
          id={checkId}
          type="checkbox"
          checked={actualiser}
          disabled={launching}
          onChange={(e) => setActualiser(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:size-5"
        />
        <label htmlFor={checkId} className="text-sm">
          Forcer l’actualisation (ignorer le cache de 30 jours)
          <span className="block text-xs text-muted-foreground">Toutes les lignes sont alors facturées au prix plein.</span>
        </label>
      </div>

      <p role="status" className={cn("text-sm", state.reason ? "text-high" : "text-muted-foreground")}>
        {state.note}
      </p>

      {pending && !stale ? (
        <div role="alertdialog" aria-label="Confirmation du coût" className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <p className="text-sm font-medium">{confirmationText({ free: pending.free, maxCostUsd: pending.maxCostUsd }, pending.actualiser)}</p>
          <div className="flex flex-col gap-2 min-[480px]:flex-row">
            <Button type="button" onClick={confirm} disabled={launching} className="pointer-coarse:min-h-10">
              {pending.free ? "Confirmer (sans coût)" : `Confirmer (${formatUsd(pending.maxCostUsd)})`}
            </Button>
            <Button type="button" variant="outline" onClick={() => setPending(null)} className="pointer-coarse:min-h-10">
              Annuler
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" onClick={ask} disabled={state.disabled} className="w-full min-[480px]:w-auto pointer-coarse:min-h-10">
          {launching ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />}
          {state.buttonLabel}
        </Button>
      )}
    </section>
  );
}
