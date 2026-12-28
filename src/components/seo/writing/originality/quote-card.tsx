"use client";

import { useId } from "react";
import type { OriginalityQuoteView } from "./overview";
import { Button } from "@/components/ui/button";
import { readableMessage } from "../service-error";
import { originalityService, quoteBlockMessage, quoteSummary } from "./logic";

export const PARAPHRASE_OPTION_LABEL = "Chercher aussi les reformulations";
export const PARAPHRASE_OPTION_HELP =
  "Une IA compare vos phrases à celles des sources pour repérer les passages reformulés. Coût en plus, indiqué dans le devis.";

/** Case à cocher de l'option « reformulations » : libellé cliquable, aide reliée à la case, cible tactile élargie. */
export function ParaphraseOption({ checked, onChange, disabled }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const helpId = useId();
  return (
    <div className="min-w-0 space-y-0.5">
      <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby={helpId}
          className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:size-5"
        />
        <span className="min-w-0 break-words">{PARAPHRASE_OPTION_LABEL}</span>
      </label>
      <p id={helpId} className="break-words pl-6 text-xs text-muted-foreground">
        {PARAPHRASE_OPTION_HELP}
      </p>
    </div>
  );
}

/** Devis affiché avant toute analyse payante : l'utilisateur confirme ou annule. Sans état métier. */
export function QuoteCard({
  quote,
  loading,
  running,
  onConfirm,
  onCancel,
  withParaphrase,
  onWithParaphraseChange,
}: {
  quote: OriginalityQuoteView | null;
  loading: boolean;
  running: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Option « reformulations » : la changer pendant la confirmation redemande le devis (case absente si non fournie). */
  withParaphrase?: boolean;
  onWithParaphraseChange?: (checked: boolean) => void;
}) {
  const option = onWithParaphraseChange ? (
    <ParaphraseOption checked={Boolean(withParaphrase)} onChange={onWithParaphraseChange} disabled={loading || !quote || running} />
  ) : null;
  if (loading || !quote) {
    return (
      <div className="min-w-0 space-y-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
        <p role="status" className="text-muted-foreground">
          Calcul du devis…
        </p>
        {option}
      </div>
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
      {option}
      {quote.message && !blocked && <p className="break-words text-muted-foreground">{readableMessage(quote.message, originalityService(quote.message))}</p>}
      {blocked && (
        <p role="alert" className="break-words rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-warning">
          {blocked}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onConfirm} disabled={running || blocked !== null}>
          {running ? "Analyse en cours…" : `Lancer l'analyse (coût : ${summary.costLabel})`}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={running}>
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
  withParaphrase,
  onWithParaphraseChange,
}: {
  onAsk: () => void;
  disabled?: boolean;
  reason?: string | null;
  hasReport: boolean;
  withParaphrase?: boolean;
  onWithParaphraseChange?: (checked: boolean) => void;
}) {
  const reasonId = useId();
  const showReason = Boolean(disabled && reason);
  return (
    <div className="min-w-0 space-y-1.5">
      {onWithParaphraseChange && <ParaphraseOption checked={Boolean(withParaphrase)} onChange={onWithParaphraseChange} />}
      <Button
        type="button"
        onClick={onAsk}
        disabled={disabled}
        aria-describedby={showReason ? reasonId : undefined}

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
