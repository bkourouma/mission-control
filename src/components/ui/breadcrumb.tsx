import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

/** Une étape du fil d'Ariane. Sans `href`, l'étape est du simple texte. */
export type BreadcrumbItem = { label: string; href?: string };

/** Fil d'Ariane. La dernière étape est la page courante (aria-current="page") et n'est pas cliquable. */
export function Breadcrumb({
  items,
  label = "Fil d'Ariane",
  className,
}: {
  items: BreadcrumbItem[];
  /** Nom de la zone de navigation pour les lecteurs d'écran. */
  label?: string;
  className?: string;
}) {
  if (items.length === 0) return null;
  return (
    <nav aria-label={label} className={cn("min-w-0", className)}>
      <ol className="type-caption flex flex-wrap items-center gap-x-1 text-muted-foreground">
        {items.map((item, index) => {
          const current = index === items.length - 1;
          return (
            <li key={`${index}-${item.label}`} className="inline-flex min-w-0 items-center gap-1">
              {index > 0 && <ChevronRight className="size-3.5 shrink-0" aria-hidden />}
              {item.href && !current ? (
                <Link
                  href={item.href}
                  className="inline-flex items-center justify-center rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                >
                  {item.label}
                </Link>
              ) : (
                <span aria-current={current ? "page" : undefined} className={cn("break-words", current && "text-foreground")}>
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
