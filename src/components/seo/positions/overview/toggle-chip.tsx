"use client";

import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Bouton à bascule en forme de pastille : l'état est dit par `aria-pressed` ET par une coche (jamais la couleur seule). */
export function ToggleChip({ pressed, onClick, children, disabled }: { pressed: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-8 items-center gap-1 rounded-md border px-2.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 pointer-coarse:min-h-10",
        pressed ? "border-primary bg-primary/15 font-medium text-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground",
      )}
    >
      {pressed ? <Check className="size-3" aria-hidden /> : null}
      {children}
    </button>
  );
}
