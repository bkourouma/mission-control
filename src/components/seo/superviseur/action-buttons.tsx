import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { actionAriaLabel } from "./detail-logic";
import { rowActions } from "./logic";
import type { RecommendationDto } from "./types";

/**
 * Boutons d'action d'une recommandation selon son cycle de vie (Appliquer / Relancer, Marquer comme fait, Rejeter, Rouvrir).
 * Partagé par la carte de la liste et par le panneau de détail ; sans état, donc testable en rendu statique.
 */
export function ActionButtons({
  rec,
  busy,
  onApply,
  onDismiss,
  onReopen,
  onDone,
}: {
  rec: RecommendationDto;
  busy: boolean;
  onApply: (rec: RecommendationDto) => void;
  onDismiss: (rec: RecommendationDto) => void;
  onReopen: (rec: RecommendationDto) => void;
  onDone: (rec: RecommendationDto) => void;
}) {
  const actions = rowActions(rec);
  if (!actions.apply && !actions.dismiss && !actions.reopen && !actions.done) return null;
  const spinner = busy ? <Loader2 className="animate-spin" aria-hidden /> : null;
  const verb = actions.apply === "retry" ? "Relancer" : "Appliquer";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.apply && (
        <Button type="button" size="sm" disabled={busy} aria-label={actionAriaLabel(verb, rec.title)} onClick={() => onApply(rec)}>
          {spinner}
          {verb}
        </Button>
      )}
      {actions.done && (
        <Button type="button" size="sm" disabled={busy} aria-label={actionAriaLabel("Marquer comme fait", rec.title)} onClick={() => onDone(rec)}>
          {spinner}
          Marquer comme fait
        </Button>
      )}
      {actions.dismiss && (
        <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={actionAriaLabel("Rejeter", rec.title)} onClick={() => onDismiss(rec)}>
          {!actions.apply && !actions.done && spinner}
          Rejeter
        </Button>
      )}
      {actions.reopen && (
        <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={actionAriaLabel("Rouvrir", rec.title)} onClick={() => onReopen(rec)}>
          {spinner}
          Rouvrir
        </Button>
      )}
    </div>
  );
}
