import { InfoTip } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { HealthGauge } from "./health-gauge";
import { OPTIMIZATION_FORMULA_TIP, SCORES_EXPLANATION, optimizationNote } from "./health-gauge-logic";

/**
 * Les deux scores côte à côte : santé (pages en erreur) et optimisation (erreurs, avertissements, remarques), chacun avec sa jauge,
 * sa tranche écrite et sa variation. Un score d'optimisation absent (audit antérieur) affiche « — » et sa mention, sans erreur.
 * Utilisable côté serveur et côté client.
 */
export function ScorePair({
  score,
  previousScore,
  optimizationScore,
  previousOptimizationScore,
  hasPrevious,
  size = "md",
  showExplanation = true,
  showTip = true,
  className,
}: {
  score: number | null;
  previousScore: number | null;
  optimizationScore: number | null;
  previousOptimizationScore: number | null;
  /** Vrai si un audit précédent existe (sinon aucune variation n'est affichée). */
  hasPrevious: boolean;
  size?: "sm" | "md" | "lg";
  showExplanation?: boolean;
  /** Infobulle de la formule (à retirer sur le document imprimé). */
  showTip?: boolean;
  className?: string;
}) {
  const note = optimizationNote(score, optimizationScore);
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className="flex min-w-0 flex-wrap items-start justify-center gap-x-6 gap-y-4">
        <section aria-label="Score de santé" className="flex min-w-0 flex-col items-center gap-1">
          <h3 className="text-sm font-medium">Score de santé</h3>
          <HealthGauge score={score} previousScore={hasPrevious ? previousScore : undefined} size={size} kind="health" />
        </section>
        <section aria-label="Score d'optimisation" className="relative flex min-w-0 flex-col items-center gap-1">
          <h3 className="flex items-center gap-1 text-sm font-medium">
            Score d&apos;optimisation
            {showTip && <InfoTip label="le calcul du score d'optimisation" text={OPTIMIZATION_FORMULA_TIP} />}
          </h3>
          <HealthGauge
            score={optimizationScore}
            previousScore={hasPrevious && optimizationScore !== null && previousOptimizationScore !== null ? previousOptimizationScore : undefined}
            size={size}
            kind="optimization"
          />
          {note && <p className="text-center text-xs text-muted-foreground">{note}</p>}
        </section>
      </div>
      {showExplanation && <p className="mx-auto max-w-xl text-center text-xs text-muted-foreground">{SCORES_EXPLANATION}</p>}
    </div>
  );
}
