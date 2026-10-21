import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * En-tête d'une section ou d'une page SEO : titre, description et zone d'actions.
 * Sur téléphone, les actions passent sous le titre.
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
    <header className={cn("flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4", className)}>
      <div className="min-w-0">
        <Heading className={cn("font-semibold tracking-tight text-balance", as === "h1" ? "text-2xl" : "text-lg")}>{title}</Heading>
        {description && <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
