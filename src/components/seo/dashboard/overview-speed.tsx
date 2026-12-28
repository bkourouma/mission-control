import { VITAL_PLAIN_NAMES, formatVital, vitalTone } from "@/components/seo/audit/speed/speed-logic";
import { RatingBadge } from "@/components/seo/audit/speed/rating-badge";
import { VITAL_RATING_LABELS, rateVital, type VitalMetric, type VitalRating } from "@/lib/seo/audit/types-speed";
import type { OverviewLinks } from "@/lib/seo/dashboard-overview";
import type { SpeedBlock as SpeedBlockData } from "@/lib/seo/dashboard-types";
import { OverviewMetric, OverviewPanel } from "./overview-panel";
import { SpeedBlock, speedNotes } from "./speed-block";

const TONE_TEXT = { good: "text-ok", warn: "text-high", bad: "text-urgent" } as const;

type OkSpeed = Extract<SpeedBlockData, { state: "OK" }>;

/** Note d'une mesure (seuils officiels) ; null quand la valeur manque. */
function ratingOf(metric: VitalMetric, value: number | null): VitalRating | null {
  return value === null ? null : rateVital(metric, value);
}

/** Nom en clair et explication de chaque indicateur technique. */
const METRIC_HELP: Partial<Record<VitalMetric, { name: string; help: string }>> = {
  lcp: { name: VITAL_PLAIN_NAMES.lcp, help: "Temps avant que le plus gros élément de la page apparaisse. Plus court = mieux." },
  inp: { name: VITAL_PLAIN_NAMES.inp, help: "Temps de réaction quand le visiteur touche ou clique. Plus court = mieux." },
  cls: { name: VITAL_PLAIN_NAMES.cls, help: "Mesure les éléments qui bougent pendant le chargement. Plus petit = mieux." },
  labScore: { name: "Sur 100", help: "Note sur 100 donnée par le test automatique de Google. Plus haut = mieux." },
};

/** Les quatre indicateurs de l'accueil, avec la note de chacun (la couleur s'ajoute au libellé, elle n'est jamais seule). */
export function speedIndicators(block: OkSpeed): { metric: VitalMetric; label: string; value: string; rating: VitalRating | null }[] {
  return [
    { metric: "lcp", label: "LCP", value: formatVital("lcp", block.lcpMs), rating: ratingOf("lcp", block.lcpMs) },
    { metric: "inp", label: "INP", value: formatVital("inp", block.inpMs), rating: ratingOf("inp", block.inpMs) },
    { metric: "cls", label: "CLS", value: formatVital("cls", block.cls), rating: ratingOf("cls", block.cls) },
    { metric: "labScore", label: "Note labo", value: formatVital("labScore", block.labScore), rating: ratingOf("labScore", block.labScore) },
  ];
}

/**
 * Panneau « Vitesse » de la vue d'ensemble : l'accueil mesuré avec PageSpeed Insights (mobile).
 * Composant de présentation (le contenu est lu par `SpeedSection`) ; sans chiffres, il affiche le bloc compact et son état.
 */
export function OverviewSpeed({ block, links }: { block: SpeedBlockData | null; links: OverviewLinks }) {
  return (
    <OverviewPanel title="Vitesse" description="L'accueil de votre site mesuré avec PageSpeed Insights (mobile)." href={links.speed} linkLabel="Voir la vitesse">
      {block === null ? (
        <p role="status" className="rounded-lg border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
          Les mesures de vitesse n&apos;ont pas pu être lues. Le reste de la page n&apos;est pas concerné ; rechargez la page dans un instant.
        </p>
      ) : block.state === "OK" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {block.rating && <RatingBadge rating={block.rating} />}
            <p className="text-xs text-muted-foreground">{speedNotes(block)}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {speedIndicators(block).map((item) => (
              <OverviewMetric
                key={item.metric}
                label={item.label}
                help={METRIC_HELP[item.metric]?.help}
                value={item.value}
                valueClassName={item.rating ? TONE_TEXT[vitalTone(item.rating)] : undefined}
              >
                <p className="type-caption text-muted-foreground">
                  {METRIC_HELP[item.metric]?.name} : {item.rating ? VITAL_RATING_LABELS[item.rating] : "Pas de donnée"}
                </p>
              </OverviewMetric>
            ))}
          </div>
          {speedIndicators(block).some((item) => item.rating !== null && item.rating !== "good") && (
            <p className="type-caption text-muted-foreground">À faire : ouvrez « Voir la vitesse » pour savoir quoi améliorer en priorité.</p>
          )}
        </div>
      ) : (
        <SpeedBlock block={block} />
      )}
    </OverviewPanel>
  );
}
