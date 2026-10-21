import { SERP_FEATURE_LABELS, type SerpFeature } from "@/lib/seo/rank-types";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { cn } from "@/lib/utils";

/** Position d'un site : « 3 » ; « — » si non classé ; « jamais relevé » si `checked` est faux. Utilisable côté serveur et client. */
export function PositionValue({ position, checked = true, className }: { position: number | null; checked?: boolean; className?: string }) {
  if (!checked) return <span className={cn("text-muted-foreground", className)}>pas relevé</span>;
  if (position === null) {
    return (
      <span className={cn("text-muted-foreground", className)} title="Non classé dans les 100 premiers résultats">
        &gt;100
      </span>
    );
  }
  return <span className={cn("font-medium tabular-nums", position <= 3 && "text-ok", className)}>{position}</span>;
}

/** Variation de places (positif = le site monte) en pastille colorée avec flèche ; « — » si inconnue. */
export function PlacesChange({ places, className }: { places: number | null; className?: string }) {
  return <DeltaBadge change={places} mode="absolute" absolute={places} unit={places !== null && Math.abs(places) >= 2 ? " places" : " place"} decimals={0} className={className} />;
}

/** Éléments de la page de résultats en pastilles ; ceux occupés par le site sont mis en avant. */
export function FeatureChips({ features, own = [], className }: { features: SerpFeature[]; own?: SerpFeature[]; className?: string }) {
  if (features.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <ul className={cn("flex flex-wrap gap-1", className)}>
      {features.map((f) => {
        const mine = own.includes(f);
        return (
          <li
            key={f}
            className={cn("rounded-md px-1.5 py-0.5 text-[11px] leading-tight whitespace-nowrap", mine ? "bg-ok/15 font-medium text-ok" : "bg-muted text-muted-foreground")}
            title={mine ? `${SERP_FEATURE_LABELS[f]} : occupé par votre site` : `${SERP_FEATURE_LABELS[f]} : présent`}
          >
            {SERP_FEATURE_LABELS[f]}
            {mine && <span className="sr-only"> (occupé par votre site)</span>}
          </li>
        );
      })}
    </ul>
  );
}
