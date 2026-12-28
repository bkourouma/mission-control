import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Lien discret d'en-tête de panneau ou d'invitation : cible tactile de 44 px au doigt. */
export const OVERVIEW_LINK =
  "inline-flex min-h-10 pointer-coarse:min-h-11 items-center rounded-md text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

/** Panneau de la vue d'ensemble : titre h2, lien vers l'onglet détaillé, contenu. */
export function OverviewPanel({
  title,
  description,
  href,
  linkLabel,
  className,
  children,
}: {
  title: string;
  description?: string;
  href?: string;
  linkLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4", className)}>
      <SectionHeader
        // Le lien reste à côté du titre dans les panneaux étroits (deux colonnes).
        className="[&>div:first-child]:basis-[min(100%,13rem)]"
        as="h2"
        title={title}
        description={description}
        actions={
          href ? (
            <Link href={href} className={OVERVIEW_LINK}>
              {linkLabel ?? "Tout voir"}
            </Link>
          ) : undefined
        }
      />
      {children}
    </section>
  );
}

/** Message d'état vide ou d'invitation, avec une action facultative (lien). */
export function OverviewNotice({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" className={cn("flex flex-col items-start gap-2 rounded-lg border border-dashed border-border px-4 py-4 text-sm", className)}>
      <p className="flex items-center gap-2 font-medium">
        {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        {title}
      </p>
      {children ? <div className="max-w-prose text-muted-foreground">{children}</div> : null}
      {action}
    </div>
  );
}

/** Un chiffre dans un panneau : libellé (avec aide), grande valeur, précisions. Un creux, pas une carte dans la carte. */
export function OverviewMetric({
  label,
  help,
  value,
  valueClassName,
  children,
}: {
  label: string;
  help?: string;
  value: ReactNode;
  valueClassName?: string;
  children?: ReactNode;
}) {
  return (
    <div className="relative min-w-0 rounded-lg bg-surface-sunken p-3">
      <div className="flex min-w-0 items-start gap-1">
        <p className="type-caption min-w-0 text-muted-foreground">{label}</p>
        {help && <InfoTip label={label} text={help} />}
      </div>
      <p className={cn("type-metric min-w-0 break-words tabular-nums", valueClassName)}>{value}</p>
      {children}
    </div>
  );
}

/** Squelette de hauteur voisine du contenu, affiché pendant la lecture d'une section. */
export function OverviewSkeleton({ className }: { className: string }) {
  return <Skeleton className={cn("w-full rounded-lg", className)} aria-busy="true" />;
}
