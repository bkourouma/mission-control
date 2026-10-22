import { CheckCircle2, KeyRound } from "lucide-react";
import { monthLabel } from "@/lib/seo/spend-summary-core";
import type { AiSpendStatus, AiState } from "@/lib/seo/ai/types";
import { cn } from "@/lib/utils";
import {
  callCountLabel,
  formatDollars,
  levelBadgeClass,
  levelBarClass,
  levelLabel,
  progressValueText,
  spendPercent,
  usageLines,
} from "./ai-settings-logic";

/**
 * Section « IA » des paramètres du site : état de la clé et du modèle, dépense du mois, plafond mensuel (lecture seule pour l'instant).
 * Composant sans état et sans appel d'API : l'état et la dépense viennent de la page. Jamais de clé affichée.
 */
export function AiSettingsSection({ state, spend, className }: { state: AiState; spend: AiSpendStatus | null; className?: string }) {
  return (
    <div className={cn("space-y-5", className)}>
      <div className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">État de l&apos;IA</h3>
        {state.configured ? (
          <div role="status" className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <p>
              <strong className="font-medium">Active.</strong>{" "}
              <span className="text-muted-foreground">
                Modèle utilisé : <span className="break-all font-mono text-foreground">{state.model}</span>
              </span>
            </p>
          </div>
        ) : (
          <div role="status" className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
            <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="space-y-1">
              <p>
                <strong className="font-medium">Non configurée.</strong> {state.message && <span className="text-muted-foreground">{state.message}</span>}
              </p>
              <p className="text-muted-foreground">
                Pour l&apos;activer, ajoutez la variable <code className="font-mono text-foreground">OPENROUTER_API_KEY</code> dans le fichier{" "}
                <code className="font-mono text-foreground">.env</code> du serveur, puis redémarrez l&apos;application.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Dépense IA du mois</h3>
        {spend ? (
          <SpendBlock spend={spend} />
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Le compteur de dépense IA est momentanément indisponible. Rechargez la page dans un instant.
          </p>
        )}
      </div>

      <div className="space-y-2 border-t border-border pt-4">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Plafond mensuel</h3>
        <p className="text-sm text-muted-foreground">Réglage commun à tous les sites</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label htmlFor="ia-plafond" className="sr-only">
            Plafond mensuel de dépense IA, en dollars
          </label>
          <input
            id="ia-plafond"
            type="text"
            disabled
            readOnly
            value={spend ? formatDollars(spend.capUsd) : ""}
            placeholder="Indisponible"
            aria-describedby="ia-plafond-aide"
            className="h-9 w-36 rounded-lg border border-input bg-muted/40 px-3 text-sm tabular-nums opacity-70"
          />
          <p id="ia-plafond-aide" className="text-sm text-muted-foreground">
            La modification du plafond arrive prochainement
          </p>
        </div>
      </div>
    </div>
  );
}

function SpendBlock({ spend }: { spend: AiSpendStatus }) {
  const percent = spendPercent(spend.spentUsd, spend.capUsd);
  const lines = usageLines(spend.byUsage);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          {formatDollars(spend.spentUsd)} dépensés sur {formatDollars(spend.capUsd)}{" "}
          <span className="font-normal text-muted-foreground">({monthLabel(spend.month)})</span>
        </p>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", levelBadgeClass(spend.level))}>{levelLabel(spend.level)}</span>
      </div>
      <div
        role="progressbar"
        aria-label={`Dépense IA de ${monthLabel(spend.month)} : ${levelLabel(spend.level).toLowerCase()}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={progressValueText(spend.spentUsd, spend.capUsd)}
        className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full transition-[width]", levelBarClass(spend.level))} style={{ width: `${percent}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">
        {spend.level === "reached" ? "Plafond atteint : plus d'appel IA possible ce mois-ci" : `Il reste ${formatDollars(spend.remainingUsd)} ce mois-ci`}
        {" · "}
        {callCountLabel(spend.callCount)}
      </p>
      {lines.length > 0 && (
        <details className="rounded-lg border border-border">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-3">
            Dépense du mois par usage
          </summary>
          <ul className="divide-y divide-border border-t border-border text-sm">
            {lines.map((l) => (
              <li key={l.label} className="flex items-baseline justify-between gap-3 px-3 py-2">
                <span className="min-w-0">{l.label}</span>
                <span className="shrink-0 tabular-nums">{formatDollars(l.costUsd)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
