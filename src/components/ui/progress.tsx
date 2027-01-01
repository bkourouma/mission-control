"use client";

import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import { cn } from "@/lib/utils";

const TONES = {
  default: "bg-primary",
  success: "bg-success",
  warning: "bg-chart-3",
  error: "bg-destructive",
} as const;

/** Barre de progression. `value={null}` : durée inconnue. */
export function Progress({
  value,
  max = 100,
  label,
  valueText,
  showValue = true,
  hideLabel = false,
  tone = "default",
  className,
}: {
  value: number | null;
  max?: number;
  /** Ce qui progresse (lu par les lecteurs d'écran, même masqué). */
  label: string;
  /** Texte de la valeur (ex. « 3 sur 10 »). Défaut : pourcentage. */
  valueText?: string;
  showValue?: boolean;
  hideLabel?: boolean;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  const known = value !== null && Number.isFinite(value) && max > 0;
  const text = valueText ?? (known ? `${Math.round(Math.min(100, Math.max(0, (value / max) * 100)))} %` : "En cours");
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={known ? value : null}
      max={max}
      aria-label={label}
      aria-valuetext={text}
      className={cn("flex w-full min-w-0 flex-col gap-1.5", className)}
    >
      {(!hideLabel || showValue) && (
        <span aria-hidden className="type-caption flex items-baseline justify-between gap-2">
          <span className="min-w-0">{hideLabel ? "" : label}</span>
          {showValue && <span className="shrink-0 tabular-nums text-muted-foreground">{text}</span>}
        </span>
      )}
      <ProgressPrimitive.Track className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <ProgressPrimitive.Indicator
          className={cn(
            "h-full rounded-full transition-[width] motion-reduce:transition-none",
            TONES[tone],
            !known && "w-1/3 animate-pulse motion-reduce:animate-none",
          )}
        />
      </ProgressPrimitive.Track>
    </ProgressPrimitive.Root>
  );
}
