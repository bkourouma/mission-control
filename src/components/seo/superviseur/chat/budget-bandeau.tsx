"use client";

import { AlertTriangle } from "lucide-react";
import { useId } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import type { ChatEtatDto } from "./chat-types";
import { LIBELLES, NBSP } from "./chat-libelles";
import { formatMontantUsd } from "./chat-formats";
import { niveauBudget, pourcentageBudget } from "./budget-logic";

export interface BudgetBandeauProps {
  etat: ChatEtatDto | undefined;
  chargement: boolean;
  erreur: boolean;
  onModifier: () => void;
}

const COULEUR_BARRE = { ok: "bg-primary", proche: "bg-amber-500", atteint: "bg-destructive" } as const;

export function BudgetBandeau({ etat, chargement, erreur, onModifier }: BudgetBandeauProps) {
  const id = useId();

  if (!etat) {
    if (chargement) {
      return (
        <div role="status" aria-label={LIBELLES.budgetTitre} className="mx-auto w-full max-w-3xl px-3 py-1.5">
          <div className="h-4 w-56 max-w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <span className="sr-only">Chargement du budget…</span>
        </div>
      );
    }
    if (erreur) {
      return (
        <p className="mx-auto w-full max-w-3xl px-3 py-1.5 text-xs text-muted-foreground">{LIBELLES.budgetErreurChargement}</p>
      );
    }
    return null;
  }

  const niveau = niveauBudget(etat);
  const pct = Math.round(pourcentageBudget(etat));
  const description = `${LIBELLES.budgetDepense}${NBSP}: ${formatMontantUsd(etat.depenseMoisUsd)} sur ${formatMontantUsd(etat.plafondUsd)}`;

  return (
    <section aria-labelledby={`${id}-titre`} className="mx-auto w-full max-w-3xl space-y-1.5 px-3 py-1.5">
      <h3 id={`${id}-titre`} className="sr-only">
        {LIBELLES.budgetTitre}
      </h3>
      {!etat.configure && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{LIBELLES.saisieNonConfigure}</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <p className="text-foreground">
          {description}
          {niveau === "atteint" && <strong className="ml-1.5 font-semibold text-destructive">Plafond atteint</strong>}
          {niveau === "proche" && <strong className="ml-1.5 font-semibold text-amber-700 dark:text-amber-400">Proche du plafond</strong>}
        </p>
        <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={onModifier}>
          {LIBELLES.budgetModifier}
        </Button>
      </div>
      <div
        role="progressbar"
        aria-label={`${LIBELLES.budgetTitre}, part du plafond mensuel utilisée`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct}${NBSP}% du plafond`}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full transition-[width] motion-reduce:transition-none", COULEUR_BARRE[niveau])} style={{ width: `${pct}%` }} />
      </div>
    </section>
  );
}
