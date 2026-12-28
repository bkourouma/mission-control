import { InfoTip, formatCount } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { distributionPercents, distributionSummary, distributionWidths } from "./distributions-logic";
import { TONE_BAR } from "./tones";
import type { DistributionView } from "./types";

/** Aide pour les répartitions dont le vocabulaire est technique. */
const HELP: Record<string, string> = {
  depth: "La profondeur est le nombre de clics nécessaires pour atteindre une page depuis l'accueil. Plus elle est faible, plus la page est facile à trouver.",
  status: "Code renvoyé par le serveur : 2xx la page s'affiche, 3xx elle renvoie vers une autre adresse, 4xx elle est introuvable ou interdite, 5xx le serveur est en panne.",
};

/**
 * Barre de répartition empilée horizontale et légende (libellé, nombre, pourcentage).
 * La légende est l'alternative texte : la couleur n'est jamais seule. Utilisable côté serveur comme côté client.
 */
export function DistributionBars({ distribution, showTip = true, className }: { distribution: DistributionView; showTip?: boolean; className?: string }) {
  const vide = distribution.total <= 0;
  const widths = distributionWidths(distribution);
  const percents = distributionPercents(distribution);

  return (
    <section className={cn("relative min-w-0 rounded-xl border border-border bg-card p-4", className)} aria-label={distribution.title}>
      <h3 className="flex items-center gap-1 text-sm font-medium">
        {distribution.title}
        {showTip && HELP[distribution.id] && <InfoTip label={distribution.title} text={HELP[distribution.id]} />}
      </h3>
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
        <ul className="mt-3 flex flex-col gap-1.5 text-sm">
          {distribution.buckets.map((b, i) => (
            <li key={b.id} className="flex min-w-0 items-center gap-2">
              <span className={cn("size-2.5 shrink-0 rounded-sm", TONE_BAR[b.tone])} aria-hidden />
              <span className="min-w-0 flex-1 break-words">{b.label}</span>
              <span className="tabular-nums font-medium">{formatCount(b.count)}</span>
              <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">{percents[i]}&nbsp;%</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
