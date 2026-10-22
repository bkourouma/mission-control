"use client";

import { useState } from "react";
import { monthLabel } from "@/lib/seo/spend-summary-core";
import type { AiSpendStatus } from "@/lib/seo/ai/types";
import { cn } from "@/lib/utils";
import { AiCapForm } from "./ai-cap-form";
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
 * Bloc « dépense du mois + plafond » de la section IA. Garde la dépense en mémoire : après un enregistrement,
 * la valeur renvoyée par le serveur remplace l'affichage (montants, barre, niveau).
 */
export function AiSpendPanel({
  siteId,
  spend: initialSpend,
  save,
}: {
  siteId: string;
  spend: AiSpendStatus | null;
  save?: (capUsd: number) => Promise<AiSpendStatus>;
}) {
  const [spend, setSpend] = useState<AiSpendStatus | null>(initialSpend);
  return (
    <>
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
        <AiCapForm siteId={siteId} initialCapUsd={spend ? spend.capUsd : null} save={save} onSaved={setSpend} />
        {spend?.level === "reached" && (
          <p role="status" className="rounded-lg border border-destructive/50 px-3 py-2 text-sm">
            <strong className="font-medium text-destructive">Plafond atteint.</strong> Les actions IA répondent par un refus tant que vous ne
            relevez pas le plafond.
          </p>
        )}
      </div>
    </>
  );
}

export function SpendBlock({ spend }: { spend: AiSpendStatus }) {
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
