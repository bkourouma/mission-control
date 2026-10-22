import { cn } from "@/lib/utils";
import { DIFFICULTY_LEVELS, difficultyLabel, difficultyLevel } from "@/lib/seo/keywords-research/types";
import { DIFFICULTY_TONE_CLASSES, formatKd } from "./keyword-format";

/**
 * Pastille de difficulté : « 42 · Abordable », teintée selon la tranche (six niveaux). Le libellé du niveau est
 * toujours écrit et l'étiquette d'accessibilité est complète : la couleur n'est jamais seule.
 */
export function DifficultyBadge({ value, showLabel = true, className }: { value: number | null; showLabel?: boolean; className?: string }) {
  const id = difficultyLevel(value);
  if (id === null) {
    return (
      <span
        role="img"
        aria-label="Difficulté inconnue"
        className={cn("inline-flex items-center rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground", className)}
      >
        <span aria-hidden="true">—</span>
      </span>
    );
  }
  const level = DIFFICULTY_LEVELS.find((l) => l.id === id);
  const tone = DIFFICULTY_TONE_CLASSES[level?.tone ?? "neutral"];
  const label = difficultyLabel(id);
  const kd = formatKd(value);
  return (
    <span
      role="img"
      aria-label={`Difficulté ${kd} sur 100 : ${label.toLowerCase()}`}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs font-medium tabular-nums",
        tone.text,
        tone.bg,
        tone.border,
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", tone.bar)} />
      <span aria-hidden="true">{showLabel ? `${kd} · ${label}` : kd}</span>
    </span>
  );
}
