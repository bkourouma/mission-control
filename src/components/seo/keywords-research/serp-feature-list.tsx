import { cn } from "@/lib/utils";
import { SERP_FEATURE_LABELS, type SerpFeature } from "@/lib/seo/keywords-research/types";

/** Éléments de la page de résultats sous forme de pastilles ; « +N » au-delà de `max` ; « Aucun » sans donnée. */
export function SerpFeatureList({ features, max = 3, className }: { features: SerpFeature[]; max?: number; className?: string }) {
  const unique = Array.from(new Set(features ?? []));
  if (unique.length === 0) return <span className={cn("text-xs text-muted-foreground", className)}>Aucun</span>;
  const limit = Math.max(0, Math.floor(max));
  const shown = unique.slice(0, limit);
  const hidden = unique.slice(limit);
  return (
    <ul className={cn("flex min-w-0 flex-wrap items-center gap-1", className)} aria-label="Éléments de la page de résultats">
      {shown.map((feature) => (
        <li key={feature} className="rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-xs text-foreground">
          {SERP_FEATURE_LABELS[feature] ?? feature}
        </li>
      ))}
      {hidden.length > 0 && (
        <li
          className="rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground"
          title={hidden.map((f) => SERP_FEATURE_LABELS[f] ?? f).join(", ")}
        >
          +{hidden.length}
        </li>
      )}
    </ul>
  );
}
