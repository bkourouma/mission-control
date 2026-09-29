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
    <section className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card", className)}>
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
        <h2 className="text-sm font-semibold">{title}</h2>
        {badge}
        {href && (
          <Link href={href} className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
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
    <div className="space-y-2 p-4 text-sm">
      <p className="font-medium">{title}</p>
      {children && <p className="text-muted-foreground">{children}</p>}
      {code && <pre className="overflow-x-auto rounded-lg bg-muted/60 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">{code}</pre>}
    </div>
  );
}
