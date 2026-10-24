"use client";

import { useId } from "react";
import type { OriginalityQuoteView } from "./overview";
import { Button } from "@/components/ui/button";
import { quoteBlockMessage, quoteSummary } from "./logic";

/** Devis affiché avant toute analyse payante : l'utilisateur confirme ou annule. Sans état métier. */
export function QuoteCard({
  quote,
  loading,
  running,
  onConfirm,
  onCancel,
}: {
  quote: OriginalityQuoteView | null;
  loading: boolean;
  running: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (loading || !quote) {
    return (
      <p role="status" className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-muted-foreground">
        Calcul du devis…
      </p>
    );
  }
  const summary = quoteSummary(quote);
  const blocked = quoteBlockMessage(quote);
  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-border bg-card px-3 py-3 text-sm">
      <ul className="list-disc space-y-1 pl-5">
        {summary.lines.map((line) => (
          <li key={line} className="break-words">{line}</li>
        ))}
      </ul>
      {summary.siteOnly && (
        <p className="break-words text-muted-foreground">
          Mode sans concurrents. Aucune page concurrente ne sera lue : le texte sera comparé aux seuls autres textes de votre site.
        </p>
      )}
      {quote.message && !blocked && <p className="break-words text-muted-foreground">{quote.message}</p>}
      {blocked && (
        <p role="alert" className="break-words rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-500">
          {blocked}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onConfirm} disabled={running || blocked !== null} className="pointer-coarse:min-h-10">
          {running ? "Analyse en cours…" : `Lancer l'analyse (coût : ${summary.costLabel})`}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={running} className="pointer-coarse:min-h-10">
          Annuler
        </Button>
      </div>
    </div>
  );
}

/** Bouton d'entrée de l'analyse ; la raison d'un blocage est affichée dessous et reliée au bouton. */
export function RunButton({
  onAsk,
  disabled,
  reason,
  hasReport,
}: {
  onAsk: () => void;
  disabled?: boolean;
  reason?: string | null;
  hasReport: boolean;
}) {
  const reasonId = useId();
  const showReason = Boolean(disabled && reason);
  return (
    <div className="min-w-0 space-y-1.5">
      <Button
        type="button"
        onClick={onAsk}
        disabled={disabled}
        aria-describedby={showReason ? reasonId : undefined}
        className="pointer-coarse:min-h-10"
      >
        {hasReport ? "Relancer l'analyse" : "Analyser l'originalité"}
      </Button>
      {showReason && (
        <p id={reasonId} className="break-words text-xs text-muted-foreground">
          {reason}
        </p>
      )}
    </div>
  );
}
