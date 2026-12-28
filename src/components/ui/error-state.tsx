"use client"; // `onRetry` est une fonction : depuis un composant serveur, passer un `action` (lien) à la place.

import { CircleAlert, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Échec de chargement d'une zone ou d'une page : ce qui s'est passé et comment s'en sortir. */
export function ErrorState({
  title = "Impossible de charger ces informations",
  description = "Vérifiez votre connexion, puis réessayez.",
  onRetry,
  retryLabel = "Réessayer",
  retrying = false,
  action,
  className,
}: {
  title?: string;
  description?: ReactNode;
  /** Affiche le bouton « Réessayer ». */
  onRetry?: () => void;
  retryLabel?: string;
  /** Nouvel essai en cours : bouton désactivé, icône qui tourne. */
  retrying?: boolean;
  /** Action libre (lien de retour, contact…), à côté de « Réessayer » ou seule. */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      data-slot="error-state"
      className={cn("flex flex-col items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-10 text-center", className)}
    >
      <CircleAlert className="size-8 text-destructive" aria-hidden />
      <p className="type-card-title text-balance">{title}</p>
      {description && <div className="type-body max-w-md text-muted-foreground">{description}</div>}
      {(onRetry || action) && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2 pointer-coarse:[&_:is(a,[data-slot=button])]:min-h-11">
          {onRetry && (
            <Button variant="outline" onClick={onRetry} disabled={retrying}>
              <RotateCw className={cn(retrying && "animate-spin motion-reduce:animate-none")} aria-hidden />
              {retryLabel}
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
