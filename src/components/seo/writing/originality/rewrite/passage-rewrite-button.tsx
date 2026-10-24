"use client";

import { useId } from "react";
import type { CopiedPassage } from "@/lib/seo/originality/types";
import { Button } from "@/components/ui/button";
import { candidateIndexes } from "./rewrite-logic";
import { useRewrite } from "./rewrite-provider";

/** Bouton « Réécrire » d'un passage de la liste. Ne rend rien sans fournisseur ni API de réécriture. */
export function PassageRewriteButton({ passage, number }: { passage: CopiedPassage; number: number }) {
  const rewrite = useRewrite();
  const reasonId = useId();
  if (!rewrite) return null;
  const known = candidateIndexes(rewrite.run.report, passage).length > 0;
  const reason = rewrite.startBlockedReason ?? (known ? null : "Ce passage ne figure plus dans le relevé.");
  const disabled = reason !== null;
  return (
    <span className="inline-flex min-w-0 flex-col gap-1">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled}
        aria-label={`Réécrire le passage n° ${number}`}
        aria-describedby={disabled ? reasonId : undefined}
        onClick={() => rewrite.ask(passage)}
        className="pointer-coarse:min-h-10"
      >
        Réécrire
      </Button>
      {disabled && (
        <span id={reasonId} className="break-words text-xs text-muted-foreground">
          {reason}
        </span>
      )}
    </span>
  );
}
