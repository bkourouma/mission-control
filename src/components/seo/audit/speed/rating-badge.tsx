import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import { VITAL_RATING_LABELS, type VitalRating } from "@/lib/seo/audit/types-speed";
import { cn } from "@/lib/utils";
import { vitalTone, type VitalToneName } from "./speed-logic";

const TONE_PILL: Record<VitalToneName, string> = {
  good: "bg-ok/10 text-ok",
  warn: "bg-high/10 text-high",
  bad: "bg-urgent/10 text-urgent",
};

const ICON = { good: CircleCheck, warn: TriangleAlert, bad: CircleX } as const;

/** Pastille Bon / À améliorer / Mauvais : icône + libellé, la couleur n'est jamais seule. */
export function RatingBadge({ rating, className }: { rating: VitalRating; className?: string }) {
  const tone = vitalTone(rating);
  const Icon = ICON[tone];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONE_PILL[tone], className)}>
      <Icon className="size-3.5" aria-hidden />
      {VITAL_RATING_LABELS[rating]}
    </span>
  );
}
