"use client";

import { ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WritingApi } from "../api-types";

export interface OriginalityPanelProps {
  api: WritingApi;
  documentId: string;
  className?: string;
}

/**
 * Coquille de l'onglet « Originalité » (lot 0). Le lot 3 la remplace par l'écran complet (jauge, devis, sources, passages).
 * Les propriétés sont déjà celles de la cible : l'éditeur n'aura plus à changer.
 */
export function OriginalityPanel({ className }: OriginalityPanelProps) {
  return (
    <section aria-label="Originalité du texte" className={cn("min-w-0 max-w-full space-y-3", className)}>
      <p className="flex items-center gap-2 rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
        Analyse à venir
      </p>
    </section>
  );
}
