import Link from "next/link";
import { AUDIT_SEVERITIES, AUDIT_SEVERITY_LABELS, type AuditSeverity } from "@/lib/seo/audit/types";
import { DeltaBadge, formatCount } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { SeverityIcon } from "./severity-badge";
import { SEVERITY_TEXT } from "./tones";
import type { SeverityCountsView } from "./types";

/** Variation du compteur (positive : plus de problèmes), null sans audit précédent. */
function countDelta(c: { value: number; previous: number | null }): number | null {
  return c.previous === null ? null : c.value - c.previous;
}

/**
 * Trois compteurs de problèmes (Erreurs, Avertissements, Remarques) avec la variation vs l'audit précédent : une baisse est bonne.
 * `hrefFor` rend toute la carte cliquable (lien) ; `onSelect` (réservé aux parents client) la rend cliquable par bouton.
 */
export function SeverityCounters({
  counts,
  hrefFor,
  onSelect,
  className,
}: {
  counts: SeverityCountsView;
  hrefFor?: (severity: AuditSeverity) => string;
  onSelect?: (severity: AuditSeverity) => void;
  className?: string;
}) {
  return (
    <ul className={cn("grid grid-cols-3 gap-2 sm:gap-3", className)} aria-label="Problèmes par niveau">
      {AUDIT_SEVERITIES.map((severity) => {
        const c = counts[severity];
        const delta = countDelta(c);
        const label = AUDIT_SEVERITY_LABELS[severity];
        const name = c.value > 1 ? `${label}s` : label;
        const interactive = Boolean(hrefFor || onSelect);
        const stretch = "outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring";
        const heading = (
          <span className={cn("flex flex-wrap items-center gap-1 text-xs font-medium max-sm:flex-col max-sm:items-start max-sm:wrap-anywhere sm:gap-1.5 sm:text-sm", SEVERITY_TEXT[severity])}>
            <SeverityIcon severity={severity} />
            {name}
          </span>
        );
        return (
          <li
            key={severity}
            className={cn("relative flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-card p-2.5 sm:p-4", interactive && "transition-colors hover:bg-muted/40")}
          >
            {hrefFor ? (
              <Link href={hrefFor(severity)} className={stretch}>
                {heading}
              </Link>
            ) : onSelect ? (
              <button type="button" onClick={() => onSelect(severity)} className={cn("text-left", stretch)}>
                {heading}
              </button>
            ) : (
              heading
            )}
            <p className="mt-auto text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{formatCount(c.value)}</p>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              <DeltaBadge change={delta} mode="absolute" absolute={delta} decimals={0} invert />
              <span>vs audit préc.</span>
            </p>
          </li>
        );
      })}
    </ul>
  );
}
