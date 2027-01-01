import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * En-tête d'une section ou d'une page SEO : titre, description et zone d'actions.
 * Le titre garde une largeur lisible (20 rem, ou toute la ligne sur petit écran) ; quand les actions ne tiennent
 * plus à côté, elles passent à la ligne suivante au lieu d'écraser le titre.
 */
export function SectionHeader({
  title,
  description,
  actions,
  as = "h1",
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  as?: "h1" | "h2";
  className?: string;
}) {
  const Heading = as;
  return (
    <header className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-3", className)}>
      <div className="min-w-0 flex-1 basis-[min(100%,20rem)]">
        <Heading className={cn("break-words text-balance", as === "h1" ? "type-page-title" : "type-section-title")}>{title}</Heading>
        {description && <p className="type-body mt-1 max-w-prose text-pretty text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
