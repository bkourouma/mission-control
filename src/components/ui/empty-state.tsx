import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * État vide commun : icône, titre, explication et action.
 * L'explication doit apprendre à se servir de l'écran (à quoi il sert, comment le remplir).
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  children,
  headingLevel,
  bordered = false,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  /** Action moins importante (ex. lien d'aide). */
  secondaryAction?: ReactNode;
  /** Contenu libre sous l'explication (ex. étapes numérotées, exemple). */
  children?: ReactNode;
  /** Rend le titre comme un vrai titre (h2 ou h3) au lieu d'un paragraphe. */
  headingLevel?: 2 | 3;
  /** Encadré en pointillés, pour un état vide posé directement sur la page. */
  bordered?: boolean;
  className?: string;
}) {
  const Title = headingLevel ? (`h${headingLevel}` as "h2" | "h3") : "p";
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col items-center gap-2 px-4 py-10 text-center",
        bordered && "rounded-xl border border-dashed border-border-strong",
        className,
      )}
    >
      {icon && (
        <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          {icon}
        </span>
      )}
      <Title className="type-card-title text-balance">{title}</Title>
      {description && <div className="type-body max-w-md text-pretty text-muted-foreground">{description}</div>}
      {children}
      {(action || secondaryAction) && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2 pointer-coarse:[&_:is(a,[data-slot=button])]:min-h-11 pointer-coarse:[&_:is(a,[data-slot=button])]:min-w-11">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
