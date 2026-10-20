import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { deltaDirection, deltaTone, type DeltaTone } from "./delta";
import { DASH, formatDelta, formatSignedPercent } from "./format";

const TONE_CLASS: Record<DeltaTone, string> = {
  good: "bg-ok/10 text-ok",
  bad: "bg-urgent/10 text-urgent",
  neutral: "bg-muted text-muted-foreground",
};

const BASE = "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums whitespace-nowrap";

/**
 * Pastille de variation : jamais la couleur seule (flèche + signe + libellé pour lecteur d'écran).
 * `change` = variation relative (fraction). En mode « absolute » on affiche `absolute` (ex. position −1,2 ;
 * `unit` s'ajoute à la valeur) ; la couleur suit alors `change` si on le connaît, sinon le signe de `absolute`.
 * `invert` : une baisse est une amélioration (position).
 */
export function DeltaBadge({
  change,
  invert,
  mode = "relative",
  absolute,
  unit,
  decimals = 1,
  className,
  showArrow = true,
}: {
  change: number | null;
  invert?: boolean;
  mode?: "relative" | "absolute";
  absolute?: number | null;
  unit?: string;
  /** Nombre de décimales du mode absolu (défaut 1). */
  decimals?: number;
  className?: string;
  showArrow?: boolean;
}) {
  const shown = mode === "absolute" ? (absolute ?? null) : change;
  if (shown === null || !Number.isFinite(shown)) {
    return (
      <span className={cn(BASE, TONE_CLASS.neutral, className)}>
        <span aria-hidden>{DASH}</span>
        <span className="sr-only">variation indisponible</span>
      </span>
    );
  }

  const basis = mode === "absolute" ? (change ?? shown) : shown;
  const direction = deltaDirection(basis);
  const tone = deltaTone(basis, { invert });
  const text = mode === "absolute" ? formatDelta(shown, decimals, unit ?? "") : formatSignedPercent(shown);
  const magnitude = (mode === "absolute" ? formatDelta(Math.abs(shown), decimals, unit ?? "") : formatSignedPercent(Math.abs(shown))).replace(/^\+/, "");
  const sentence = direction === "flat" ? `stable (${magnitude})` : `en ${direction === "up" ? "hausse" : "baisse"} de ${magnitude}`;
  const Icon = direction === "up" ? ArrowUpRight : direction === "down" ? ArrowDownRight : Minus;

  return (
    <span className={cn(BASE, TONE_CLASS[tone], className)}>
      {showArrow && <Icon className="size-3.5 shrink-0" aria-hidden />}
      <span aria-hidden>{text}</span>
      <span className="sr-only">{sentence}</span>
    </span>
  );
}
