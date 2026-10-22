import { Button } from "@/components/ui/button";
import { capReachedMessage } from "@/lib/seo/keywords-research/cost";
import { cn } from "@/lib/utils";
import type { KeywordQuote } from "./api-types";
import { dataDateLabel, formatUsd } from "./keyword-format";

/** Part (0 à 100) de `value` dans `cap`, bornée ; plafond nul ou invalide : 0. */
function percentOf(value: number, cap: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(cap) || cap <= 0) return 0;
  return Math.min(100, Math.max(0, (value / cap) * 100));
}

/**
 * Devis affiché AVANT une recherche payante : coût estimé détaillé par appel, dépense du mois et plafond.
 * Composant sans état : l'écran décide de la suite (`onConfirm`, `onForce`, `onCancel`).
 *
 * - Recherche déjà en mémoire : l'afficher ne coûte rien ; « Actualiser quand même » (si `onForce`) refait l'appel payant.
 * - Plafond dépassé : message d'alerte ; la confirmation d'un appel payant est désactivée, « Annuler » reste actif.
 */
export function QuotePanel({
  quote,
  confirmLabel,
  busy = false,
  onConfirm,
  onForce,
  onCancel,
  notice,
  className,
}: {
  quote: KeywordQuote;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onForce?: () => void;
  onCancel?: () => void;
  siteId?: string;
  /** Explication affichée au-dessus du devis (par exemple : le coût a changé depuis le devis précédent). */
  notice?: string;
  className?: string;
}) {
  const { estimate, fromCache, cachedAt, spentUsd, capUsd, exceedsCap, worstCaseUsd } = quote;
  // Afficher une copie en mémoire est gratuit, même si une nouvelle recherche dépasserait le plafond.
  const confirmBlocked = exceedsCap && !fromCache;
  const spentPct = percentOf(spentUsd, capUsd);
  const estimatePct = Math.min(100 - spentPct, percentOf(estimate.usd, capUsd));

  return (
    <section aria-label="Coût de la recherche" className={cn("min-w-0 space-y-3 rounded-xl border border-border bg-card p-4", className)}>
      {notice && (
        <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-300">
          {notice}
        </p>
      )}
      {fromCache ? (
        <p className="text-sm text-foreground">
          Cette recherche est déjà en mémoire ({cachedAt ? dataDateLabel(cachedAt) : "données récentes"}) : l’afficher ne coûte rien.
        </p>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-foreground">
            Coût estimé de la recherche : <strong className="tabular-nums">{formatUsd(estimate.usd)}</strong>
          </p>
          {estimate.parts.length > 0 && (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {estimate.parts.map((line, index) => (
                <li key={`${index}-${line.label}`} className="flex min-w-0 items-baseline justify-between gap-3">
                  <span className="min-w-0">{line.label}</span>
                  <span className="shrink-0 tabular-nums">{formatUsd(line.usd)}</span>
                </li>
              ))}
            </ul>
          )}
          {typeof worstCaseUsd === "number" && worstCaseUsd > estimate.usd && (
            <p className="text-xs text-muted-foreground">
              Jusqu’à <span className="tabular-nums">{formatUsd(worstCaseUsd)}</span> si rien n’était encore en mémoire : le montant exact dépend des idées trouvées.
            </p>
          )}
        </div>
      )}

      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          {`Dépense du mois : ${formatUsd(spentUsd)} sur ${formatUsd(capUsd)}`}
        </p>
        <div aria-hidden="true" className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary" style={{ width: `${spentPct}%` }} />
          {!fromCache && <div className="h-full bg-amber-500" style={{ width: `${estimatePct}%` }} />}
        </div>
      </div>

      {exceedsCap && (
        <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-300">
          {capReachedMessage({ spentUsd, estimateUsd: estimate.usd, capUsd })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={busy || confirmBlocked} onClick={onConfirm}>
          {confirmLabel}
        </Button>
        {onForce && fromCache && (
          <Button type="button" variant="outline" disabled={busy || exceedsCap} onClick={onForce}>
            Actualiser quand même (≈ {formatUsd(estimate.usd)})
          </Button>
        )}
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
          Annuler
        </Button>
        {busy && (
          <span role="status" className="text-sm text-muted-foreground">
            Recherche en cours…
          </span>
        )}
      </div>
    </section>
  );
}
