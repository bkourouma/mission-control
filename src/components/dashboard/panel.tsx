import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Cadre commun des blocs de l'accueil : titre, icône, lien « Voir tout » optionnel. */
export function Panel({
  title,
  icon,
  href,
  hrefLabel = "Voir tout",
  badge,
  className,
  children,
}: {
  title: string;
  icon: ReactNode;
  href?: string;
  hrefLabel?: string;
  badge?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card", className)}>
      <header className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <span className="shrink-0 text-muted-foreground [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
        <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
        {badge}
        {href && (
          <Link href={href} aria-label={`${hrefLabel} : ${title}`}
            className="-my-1 -mr-2 ml-auto inline-flex min-h-10 shrink-0 items-center rounded-md px-2 text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-8">
            {hrefLabel}
          </Link>
        )}
      </header>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

/** Message « rien ici pour l'instant » avec, si utile, un exemple à copier. */
export function EmptyPanel({ title, children, code }: { title: string; children?: ReactNode; code?: string }) {
  return (
    <div className="min-w-0 space-y-2 p-4 text-sm">
      <p className="font-medium">{title}</p>
      {children && <p className="text-muted-foreground">{children}</p>}
      {code && <pre className="overflow-x-auto rounded-lg bg-muted/60 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">{code}</pre>}
    </div>
  );
}
