import { NOT_RANKED_LABEL, RANK_DEVICE_BADGE_LABELS, SERP_FEATURE_LABELS, type RankDevice, type SerpFeature } from "@/lib/seo/rank-types";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { cn } from "@/lib/utils";

/** Explication d'un libellé de relevé incertain. */
export function positionNoteTitle(note: string): string {
  if (note === "À confirmer") return "Variation inhabituelle détectée : une vérification automatique est planifiée.";
  if (note === "Non confirmé") return "Relevé non vérifié : plafond de vérifications atteint ou délai dépassé.";
  return "La page de résultats lue était incomplète : l'absence du site au-delà de ce rang n'est pas établie.";
}

/** Position d'un site : « 3 » ; « Hors top 100 » si non classé (jamais « >100 » ni « 100 ») ; « pas relevé » si `checked` est faux. Utilisable côté serveur et client. */
export function PositionValue({ position, checked = true, note, className }: { position: number | null; checked?: boolean; note?: string; className?: string }) {
  if (!checked) return <span className={cn("text-muted-foreground", className)}>pas relevé</span>;
  // Absence non établie : le libellé du relevé remplace « Hors top 100 ».
  if (position === null && note) return <span className={cn("text-muted-foreground", className)} title={positionNoteTitle(note)}>{note}</span>;
  if (position === null) {
    return (
      <span className={cn("text-muted-foreground", className)} title="Non classé dans les 100 premiers résultats relevés">
        {NOT_RANKED_LABEL}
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

/** Badge de l'appareil de la série affichée : « Mobile » ou « Desktop » (jamais un état implicite). Utilisable côté serveur et client. */
export function DeviceBadge({ device, className }: { device: RankDevice; className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap text-foreground", className)}
      title={`Série affichée : relevés ${RANK_DEVICE_BADGE_LABELS[device]}`}
    >
      {RANK_DEVICE_BADGE_LABELS[device]}
    </span>
  );
}
