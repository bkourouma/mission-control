import { KeyRound, PauseCircle } from "lucide-react";
import { formatUsd } from "@/components/seo/concurrents/usd";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { collectionStateLabel, lastCheckedLabel, monthLabel, progressText, type SpendSummary } from "@/lib/seo/spend-summary-core";
import { cn } from "@/lib/utils";
import {
  alertTextClass,
  barClass,
  CAP_HELP,
  ESTIMATE_HELP,
  forecastCoverage,
  forecastSentence,
  NOT_CONFIGURED_TEXT,
  NOT_CONFIGURED_TITLE,
  progressLabel,
  progressValueText,
  remainingSentence,
  spentSentence,
  stateMessage,
} from "./logic";

/**
 * Compteur de dépense DataForSEO complet (Paramètres du site) : barre accessible, reste, coût prévisionnel, état de la collecte,
 * ventilation repliable. Composant sans état : le résumé vient de `loadSpendSummary`.
 */
export function SpendCounter({ summary, archived, className }: { summary: SpendSummary; archived?: boolean; className?: string }) {
  const s = summary;
  const message = stateMessage(s);
  const progress = progressText(s.collection);
  const last = lastCheckedLabel(s.collection.lastCheckedAt);

  return (
    <div className={cn("relative space-y-4", className)}>
      {archived && (
        <p role="status" className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
          <span className="font-medium">Site archivé : les relevés sont à l&apos;arrêt.</span>{" "}
          <span className="text-muted-foreground">Aucune position n&apos;est relevée tant que le site n&apos;est pas désarchivé. Le compteur ci-dessous porte sur l&apos;ensemble de vos sites.</span>
        </p>
      )}

      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-medium">
            {spentSentence(s)} <span className="font-normal text-muted-foreground">({monthLabel(s.month)})</span>
          </p>
          <InfoTip label="plafond mensuel" text={CAP_HELP} />
        </div>
        <div
          role="progressbar"
          aria-label={progressLabel(s)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={s.percentUsed}
          aria-valuetext={progressValueText(s)}
          className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div className={cn("h-full rounded-full transition-[width]", barClass(s.alertLevel))} style={{ width: `${s.percentUsed}%` }} />
        </div>
        <p className={cn("text-sm", alertTextClass(s.alertLevel))}>{remainingSentence(s)}</p>
      </div>

      {message && (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
          {s.alertLevel === "cap_reached" && <PauseCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />}
          <span>{message}</span>
        </p>
      )}

      {s.collection.state === "not_configured" && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
          <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            <strong className="font-medium">{NOT_CONFIGURED_TITLE}.</strong> <span className="text-muted-foreground">{NOT_CONFIGURED_TEXT}</span>
          </p>
        </div>
      )}

      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="space-y-0.5">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Collecte</dt>
          <dd className="font-medium">{archived ? "À l'arrêt (site archivé)" : collectionStateLabel(s.collection.state)}</dd>
          {!archived && progress && <dd className="text-muted-foreground">{progress}</dd>}
          <dd className="text-muted-foreground">{last ? `Dernier relevé : ${last}` : "Aucun relevé pour le moment"}</dd>
        </div>
        <div className="space-y-0.5">
          <dt className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Coût prévisionnel
            <InfoTip label="coût prévisionnel" text={ESTIMATE_HELP} />
          </dt>
          <dd className="font-medium">{formatUsd(s.forecast.totalUsd)} par mois</dd>
          <dd className="text-muted-foreground">{forecastSentence(s.forecast)}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">{forecastCoverage(s.forecast.devices)}</p>

      {s.breakdown && (
        <details className="rounded-lg border border-border">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-3">Dépense du mois par service</summary>
          {s.breakdown.length === 0 ? (
            <p className="px-3 pb-3 text-sm text-muted-foreground">Aucune dépense enregistrée ce mois-ci.</p>
          ) : (
            <ul className="divide-y divide-border border-t border-border text-sm">
              {s.breakdown.map((line) => (
                <li key={line.label} className="flex items-baseline justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    {line.label} <span className="text-muted-foreground">({line.count} appel{line.count > 1 ? "s" : ""})</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{formatUsd(line.costUsd)}</span>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}
