import type { ReactNode } from "react";
import { Breadcrumb, type BreadcrumbItem } from "@/components/ui/breadcrumb";
import { cn } from "@/lib/utils";

/**
 * En-tête de page commun : fil d'Ariane, icône, titre, description et actions.
 * Le titre garde une largeur lisible : si la place manque, les actions passent à la ligne.
 */
export function PageHeader({
  title,
  description,
  subtitle,
  actions,
  icon,
  breadcrumbs,
  as: Heading = "h1",
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** Synonyme de `description` (ancien en-tête du CRM). `description` l'emporte. */
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Icône décorative devant le titre (élément, ex. `<Inbox />`). */
  icon?: ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  /** Niveau du titre : « h1 » pour une page (défaut), « h2 » pour une section. */
  as?: "h1" | "h2";
  className?: string;
}) {
  const text = description ?? subtitle;
  return (
    <header className={cn("flex min-w-0 flex-col gap-2", className)}>
      {breadcrumbs && <Breadcrumb items={breadcrumbs} />}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-[min(100%,26rem)]">
          <div className="flex items-start gap-2">
            {icon && (
              <span aria-hidden className="mt-0.5 flex shrink-0 items-center text-muted-foreground [&_svg:not([class*='size-'])]:size-6">
                {icon}
              </span>
            )}
            <Heading className={cn("min-w-0 break-words text-balance", Heading === "h1" ? "type-page-title" : "type-section-title")}>{title}</Heading>
          </div>
          {text && <div className="type-body mt-1 max-w-[70ch] text-pretty text-muted-foreground">{text}</div>}
        </div>
        {actions && (
          <div className="flex max-w-full flex-wrap items-center gap-2 pointer-coarse:[&_:is(a,[data-slot=button])]:min-h-11 pointer-coarse:[&_:is(a,[data-slot=button])]:min-w-11">
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}
