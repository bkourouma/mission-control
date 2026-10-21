import Link from "next/link";
import { SEO_CHART_VARS } from "./palette";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { DeltaBadge } from "./delta-badge";
import { InfoTip } from "./info-tip";
import { Sparkline } from "./sparkline";

/** Carte d'indicateur façon Semrush : libellé, grande valeur, variation, mini-courbe. Utilisable côté serveur et client. */
export function KpiCard({
  label,
  value,
  change,
  invertDelta,
  deltaMode,
  deltaAbsolute,
  deltaUnit,
  deltaDecimals,
  comparisonLabel = "vs période préc.",
  help,
  sparkline,
  previousSparkline,
  hint,
  href,
  loading,
  className,
}: {
  label: string;
  value: string;
  change?: number | null;
  invertDelta?: boolean;
  deltaMode?: "relative" | "absolute";
  deltaAbsolute?: number | null;
  deltaUnit?: string;
  /** Décimales de la variation en mode absolu (défaut 1). */
  deltaDecimals?: number;
  /** Libellé de comparaison affiché après la variation (défaut « vs période préc. »). */
  comparisonLabel?: string;
  /** Texte d'aide : infobulle accessible (bouton « i », clic ou toucher, Échap). */
  help?: string;
  sparkline?: number[];
  previousSparkline?: number[];
  hint?: string;
  href?: string;
  loading?: boolean;
  className?: string;
}) {
  const base = cn(
    SEO_CHART_VARS + " relative flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-card p-4",
    href && "transition-colors hover:bg-muted/40 has-[a:focus-visible]:ring-3 has-[a:focus-visible]:ring-ring/50",
    className,
  );

  if (loading) {
    return (
      <div className={base} aria-busy="true" role="status" aria-label={`${label} : chargement`}>
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-5 w-32" />
        <Skeleton className="mt-1 h-9 w-full" />
      </div>
    );
  }

  const showDelta = change !== undefined || deltaAbsolute !== undefined;

  return (
    <div className={base}>
      <div className="flex min-w-0 items-start gap-1">
        <p className="min-w-0 text-xs leading-snug text-muted-foreground">
          {href ? (
            // Le lien étend sa zone cliquable à toute la carte (after:inset-0) sans envelopper le contenu.
            <Link href={href} className="outline-none after:absolute after:inset-0 after:rounded-xl">
              {label}
            </Link>
          ) : (
            label
          )}
        </p>
        {help && <InfoTip label={label} text={help} />}
      </div>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      {showDelta && (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <DeltaBadge change={change ?? null} invert={invertDelta} mode={deltaMode} absolute={deltaAbsolute} unit={deltaUnit} decimals={deltaDecimals} />
          <span>{comparisonLabel}</span>
        </p>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {sparkline && sparkline.length > 0 && <Sparkline values={sparkline} previous={previousSparkline} height={36} className="mt-1" />}
    </div>
  );
}
