import { formatCount } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { distributionPercents, distributionSummary, distributionWidths } from "./distributions-logic";
import { TONE_BAR } from "./tones";
import type { DistributionView } from "./types";

/**
 * Barre de répartition empilée horizontale et légende (libellé, nombre, pourcentage).
 * La légende est l'alternative texte : la couleur n'est jamais seule. Utilisable côté serveur comme côté client.
 */
export function DistributionBars({ distribution, className }: { distribution: DistributionView; className?: string }) {
  const vide = distribution.total <= 0;
  const widths = distributionWidths(distribution);
  const percents = distributionPercents(distribution);

  return (
    <section className={cn("min-w-0 rounded-xl border border-border bg-card p-4", className)} aria-label={distribution.title}>
      <h3 className="text-sm font-medium">{distribution.title}</h3>
      {distribution.description && <p className="mt-0.5 text-xs text-muted-foreground">{distribution.description}</p>}

      <div role="img" aria-label={distributionSummary(distribution)} className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-muted">
        {!vide &&
          distribution.buckets.map((b, i) =>
            widths[i] > 0 ? <div key={b.id} className={cn("h-full", TONE_BAR[b.tone])} style={{ width: `${widths[i]}%` }} /> : null,
          )}
      </div>

      {vide ? (
        <p className="mt-3 text-sm text-muted-foreground">Aucune donnée pour cette répartition.</p>
      ) : (
        <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
          {distribution.buckets.map((b, i) => (
            <li key={b.id} className="flex min-w-0 items-center gap-2">
              <span className={cn("size-2.5 shrink-0 rounded-sm", TONE_BAR[b.tone])} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{b.label}</span>
              <span className="tabular-nums font-medium">{formatCount(b.count)}</span>
              <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">{percents[i]}&nbsp;%</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
