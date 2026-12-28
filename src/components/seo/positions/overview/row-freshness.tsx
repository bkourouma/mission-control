import { Fragment } from "react";
import { checkedLine } from "./logic";

/** Texte « A · B · C » dont chaque segment reste insécable : la ligne ne se coupe qu'entre deux segments. Texte inchangé. */
export function Segments({ text }: { text: string }) {
  return text.split(" · ").map((part, i) => (
    <Fragment key={i}>
      {i > 0 && "\u00a0· "}
      <span className="whitespace-nowrap">{part}</span>
    </Fragment>
  ));
}

/**
 * Petite ligne « Relevé 16 nov. · il y a 2 j » (+ mention textuelle « ancien » au-delà de 8 jours). Rien si la date est inconnue.
 * Réutilisée par les tableaux Pages et Éléments SERP.
 */
export function CheckedLine({ checkedAt, ageDays, className }: { checkedAt: string | null | undefined; ageDays: number | null | undefined; className?: string }) {
  const line = checkedLine(checkedAt, ageDays);
  if (!line) return null;
  return (
    <span className={className ?? "block text-[11px] leading-tight text-muted-foreground"}>
      <Segments text={`Relevé ${line.text}`} />
      {line.stale ? <span className="ml-1 rounded border border-border px-1 font-medium text-foreground">ancien</span> : null}
    </span>
  );
}
