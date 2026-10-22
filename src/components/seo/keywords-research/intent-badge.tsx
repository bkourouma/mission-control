import { cn } from "@/lib/utils";
import type { KeywordIntent } from "@/lib/seo/keywords-research/types";
import { intentLabel } from "./keyword-format";

/** Pastille d'intention de recherche (libellé écrit en toutes lettres) ; intention inconnue : « — ». */
export function IntentBadge({ intent, className }: { intent: KeywordIntent | null; className?: string }) {
  if (!intent) {
    return (
      <span role="img" aria-label="Intention inconnue" className={cn("text-xs text-muted-foreground", className)}>
        <span aria-hidden="true">—</span>
      </span>
    );
  }
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-xs text-foreground", className)}>
      {intentLabel(intent)}
    </span>
  );
}
