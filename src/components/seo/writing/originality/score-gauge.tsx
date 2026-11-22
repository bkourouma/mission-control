import { InfoTip } from "@/components/seo/ui/info-tip";
import { cn } from "@/lib/utils";
import type { OriginalityLevel } from "@/lib/seo/originality/types";
import { LEVEL_ADVICE, LEVEL_LABELS, levelClasses } from "./logic";

/** Grande note d'originalité (0-100) avec jauge, niveau en toutes lettres et conseil. Composant sans état. */
export function ScoreGauge({
  score,
  level,
  headline,
  stale,
  className,
}: {
  score: number;
  level: OriginalityLevel;
  headline: string;
  stale: boolean;
  className?: string;
}) {
  const value = Math.max(0, Math.min(100, Math.round(score)));
  const classes = levelClasses(level);
  return (
    <div className={cn("relative min-w-0 space-y-2", className)}>
      <p className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Note d&apos;originalité
        <InfoTip
          label="note d'originalité"
          text="Note de 0 à 100 : plus elle est haute, moins votre texte reprend mot pour mot des passages d'autres pages. Elle ne compte que les passages repris à l'identique ; les reformulations et les répétitions n'abaissent pas la note."
        />
      </p>
      <div className={cn("flex flex-wrap items-baseline gap-x-3 gap-y-1", stale && "opacity-60")}>
        <p className={cn("text-4xl font-semibold tabular-nums", classes.text)}>
          {value}
          <span className="text-lg text-muted-foreground">/100</span>
        </p>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", classes.badge)}>{LEVEL_LABELS[level]}</span>
        {stale && <span className="text-xs text-muted-foreground">ancienne note</span>}
      </div>
      <div
        role="meter"
        aria-label="Note d'originalité"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value} sur 100, ${LEVEL_LABELS[level]}`}
        className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", stale && "opacity-60")}
      >
        <div className={cn("h-full rounded-full", classes.bar)} style={{ width: `${value}%` }} />
      </div>
      <p className="break-words text-sm text-muted-foreground">{headline}</p>
      <p className="break-words text-sm">{LEVEL_ADVICE[level]}</p>
    </div>
  );
}
