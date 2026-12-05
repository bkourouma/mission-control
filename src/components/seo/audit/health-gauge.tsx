import { HEALTH_BAND_LABELS } from "@/lib/seo/audit/types";
import { DeltaBadge } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { formatScore, gaugeAltText, type GaugeKind, gaugeAngle, gaugeArcPath, scoreBand, scoreDeltaPoints } from "./health-gauge-logic";
import { HEALTH_BAND_STROKE, HEALTH_BAND_TEXT } from "./tones";

const SIZES = {
  sm: { box: "w-36", value: "text-3xl", label: "text-xs" },
  md: { box: "w-52", value: "text-4xl", label: "text-sm" },
  lg: { box: "w-72", value: "text-5xl", label: "text-base" },
} as const;

// Géométrie du demi-cercle dans un repère 200 x 112.
const CX = 100;
const CY = 100;
const R = 84;

/**
 * Jauge du score de santé (0-100) en demi-cercle. La tranche (faible, moyen, bon, excellent) est écrite en toutes lettres
 * sous la valeur : la couleur n'est jamais seule. Score absent : jauge neutre, « — ». Variation en points vs audit précédent.
 * Utilisable côté serveur et côté client.
 */
export function HealthGauge({
  score,
  previousScore,
  size = "md",
  kind = "health",
  className,
}: {
  score: number | null;
  previousScore?: number | null;
  size?: "sm" | "md" | "lg";
  /** Score montré : santé (par défaut) ou optimisation. Change le texte alternatif. */
  kind?: GaugeKind;
  className?: string;
}) {
  const band = scoreBand(score);
  const s = SIZES[size];
  const track = gaugeArcPath(CX, CY, R, 180);
  const value = gaugeArcPath(CX, CY, R, gaugeAngle(score));
  const delta = scoreDeltaPoints(score, previousScore);
  const showDelta = previousScore !== undefined;

  return (
    <div className={cn("flex min-w-0 flex-col items-center gap-1", className)}>
      <div className={cn("relative max-w-full", s.box)}>
        <svg viewBox="0 0 200 112" role="img" aria-label={gaugeAltText(score, kind)} className="block h-auto w-full">
          <path d={track} fill="none" strokeWidth={16} strokeLinecap="round" className="stroke-muted" />
          {value && <path d={value} fill="none" strokeWidth={16} strokeLinecap="round" className={band ? HEALTH_BAND_STROKE[band] : "stroke-muted-foreground/40"} />}
        </svg>
        <p
          aria-hidden
          className={cn("absolute inset-x-0 bottom-0 text-center leading-none font-semibold tracking-tight tabular-nums", s.value, band ? HEALTH_BAND_TEXT[band] : "text-muted-foreground")}
        >
          {formatScore(score)}
        </p>
      </div>
      <p className={cn("font-medium", s.label, band ? HEALTH_BAND_TEXT[band] : "text-muted-foreground")}>
        {band ? HEALTH_BAND_LABELS[band] : "Score indisponible"}
      </p>
      {showDelta && (
        <p className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <DeltaBadge change={delta} mode="absolute" absolute={delta} unit={delta !== null && Math.abs(delta) >= 2 ? " pts" : " pt"} />
          <span>vs audit préc.</span>
        </p>
      )}
    </div>
  );
}
