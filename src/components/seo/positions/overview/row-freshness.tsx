import { checkedLine } from "./logic";

/**
 * Petite ligne « Relevé 16 nov. · il y a 2 j » (+ mention textuelle « ancien » au-delà de 8 jours). Rien si la date est inconnue.
 * Réutilisée par les tableaux Pages et Éléments SERP.
 */
export function CheckedLine({ checkedAt, ageDays, className }: { checkedAt: string | null | undefined; ageDays: number | null | undefined; className?: string }) {
  const line = checkedLine(checkedAt, ageDays);
  if (!line) return null;
  return (
    <span className={className ?? "block text-[11px] leading-tight text-muted-foreground"}>
      Relevé {line.text}
      {line.stale ? <span className="ml-1 rounded border border-border px-1 font-medium text-foreground">ancien</span> : null}
    </span>
  );
}
