import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Détails repliés destinés à la personne technique : jamais la première chose lue. */
export function TechnicalHelp({ summary = "Aide technique", children, className }: { summary?: string; children: ReactNode; className?: string }) {
  return (
    <details className={cn("type-caption text-muted-foreground", className)}>
      <summary className="w-fit cursor-pointer rounded-md py-1 underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3.5">
        {summary}
      </summary>
      <div className="mt-1 space-y-1 break-words">{children}</div>
    </details>
  );
}
