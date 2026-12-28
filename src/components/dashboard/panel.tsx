import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Cadre commun des blocs de l'accueil : titre, icône, aide, lien « Voir tout » optionnel. */
export function Panel({
  title,
  icon,
  href,
  hrefLabel = "Voir tout",
  badge,
  help,
  id,
  className,
  children,
}: {
  title: string;
  icon: ReactNode;
  href?: string;
  hrefLabel?: string;
  badge?: ReactNode;
  /** Aide courte à côté du titre (élément, ex. `<InfoTip />`). */
  help?: ReactNode;
  /** Ancre de la page (liens internes de l'accueil). */
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className={cn("min-w-0 scroll-mt-4", className)}>
      <Card className="h-full gap-0 py-0">
        <CardHeader className="relative flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border py-1.5 [.border-b]:pb-1.5">
          <span className="shrink-0 text-muted-foreground [&_svg]:size-4" aria-hidden>
            {icon}
          </span>
          <CardTitle className="min-w-0">
            <h2>{title}</h2>
          </CardTitle>
          {help}
          {badge}
          {href && (
            <Link href={href} aria-label={`${hrefLabel} : ${title}`} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-mr-2 ml-auto text-muted-foreground pointer-coarse:min-h-11")}>
              {hrefLabel}
            </Link>
          )}
        </CardHeader>
        <CardContent className="flex-1 px-0">{children}</CardContent>
      </Card>
    </section>
  );
}

/** Message « rien ici pour l'instant » avec, si utile, un exemple à copier. */
export function EmptyPanel({ title, children, code }: { title: string; children?: ReactNode; code?: string }) {
  return (
    <div className="min-w-0 space-y-2 p-4 text-sm">
      <p className="font-medium">{title}</p>
      {children && <p className="text-muted-foreground">{children}</p>}
      {code && <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg bg-muted/60 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">{code}</pre>}
    </div>
  );
}
