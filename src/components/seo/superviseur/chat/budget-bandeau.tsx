"use client";

import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChatEtatDto } from "./chat-types";
import { LIBELLES, NBSP } from "./chat-libelles";
import { formatMontantUsd } from "./chat-formats";
import { niveauBudget, pourcentageBudget } from "./budget-logic";

export interface BudgetBandeauProps {
  etat: ChatEtatDto | undefined;
  chargement: boolean;
  erreur: boolean;
  onModifier: () => void;
  /** Relance la lecture du budget après un échec. */
  onReessayer?: () => void;
}

const TON_BARRE = { ok: "default", proche: "warning", atteint: "error" } as const;

export function BudgetBandeau({ etat, chargement, erreur, onModifier, onReessayer }: BudgetBandeauProps) {
  const id = useId();

  if (!etat) {
    if (chargement) {
      return (
        <div role="status" aria-label={LIBELLES.budgetTitre} className="mx-auto w-full max-w-3xl px-3 py-1.5">
          <Skeleton className="h-4 w-56 max-w-full" />
          <span className="sr-only">Chargement du budget…</span>
        </div>
      );
    }
    if (erreur) {
      return (
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
          <p className="min-w-0 flex-1">{LIBELLES.budgetErreurChargement}</p>
          {onReessayer ? (
            <Button type="button" variant="outline" size="sm" onClick={onReessayer}>
              {LIBELLES.reessayer}
            </Button>
          ) : null}
        </div>
      );
    }
    return null;
  }

  const niveau = niveauBudget(etat);
  const pct = Math.round(pourcentageBudget(etat));
  const description = `${LIBELLES.budgetDepense}${NBSP}: ${formatMontantUsd(etat.depenseMoisUsd)} sur ${formatMontantUsd(etat.plafondUsd)}`;

  return (
    <section aria-labelledby={`${id}-titre`} className="mx-auto w-full max-w-3xl shrink-0 px-3 py-1">
      <h3 id={`${id}-titre`} className="sr-only">
        {LIBELLES.budgetTitre}
      </h3>
      {/* IA non configurée : le message est affiché une seule fois, sous la zone de saisie (qu'il décrit). */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <p className="shrink-0 text-muted-foreground tabular-nums max-sm:sr-only">{description}</p>
        <span aria-hidden className="shrink-0 text-muted-foreground tabular-nums sm:hidden">
          {formatMontantUsd(etat.depenseMoisUsd)} sur {formatMontantUsd(etat.plafondUsd)}
        </span>
        {niveau === "atteint" && <Badge variant="destructive">Plafond atteint</Badge>}
        {niveau === "proche" && <Badge variant="warning">Proche du plafond</Badge>}
        <div className="min-w-4 flex-1">
          <Progress
            label={`${LIBELLES.budgetTitre}, part du plafond mensuel utilisée`}
            value={pct}
            max={100}
            valueText={`${pct}${NBSP}% du plafond`}
            tone={TON_BARRE[niveau]}
            showValue={false}
            hideLabel
          />
        </div>
        <Button type="button" variant="ghost" size="xs" className="ml-auto shrink-0" onClick={onModifier}>
          {LIBELLES.budgetModifier}
        </Button>
      </div>
    </section>
  );
}
