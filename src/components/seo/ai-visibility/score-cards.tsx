import type { VisibilityOverviewDto } from "@/lib/seo/ai-visibility/api-types";
import { KpiCard } from "../ui/kpi-card";
import { pointsUnit } from "../ui/format";
import { answersLabel, formatRunDate, formatScorePercent, modelLabelOf, overallSentence } from "./logic";

type Props = Pick<VisibilityOverviewDto, "overall" | "byModel" | "trend" | "models" | "run" | "previousRun">;

/** Score global (part des réponses qui citent le site), tendance par rapport au relevé précédent et score par modèle. */
export function ScoreCards({ overall, byModel, trend, models, run, previousRun }: Props) {
  const delta = trend.delta;
  const hint = [answersLabel(overall.total), run ? `relevé du ${formatRunDate(run.date)}` : null].filter(Boolean).join(" · ");
  return (
    <section aria-labelledby="visibility-scores" className="space-y-3">
      <h2 id="visibility-scores" className="sr-only">
        Scores de visibilité
      </h2>
      <p className="text-sm text-muted-foreground">{overallSentence(overall.percent)}.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Score global"
          value={formatScorePercent(overall.percent)}
          help="Part des réponses des modèles d'IA qui citent votre site, dans leurs sources ou dans leur texte. Les réponses en échec ne comptent pas."
          hint={hint}
          {...(delta !== null && previousRun
            ? { change: delta, deltaMode: "absolute" as const, deltaAbsolute: delta, deltaUnit: pointsUnit(delta), comparisonLabel: `vs relevé du ${formatRunDate(previousRun.date)}` }
            : {})}
        />
        {byModel.map((m) => (
          <KpiCard key={m.model} label={modelLabelOf(models, m.model)} value={formatScorePercent(m.percent)} hint={`${answersLabel(m.total)} · ${m.cited} citation${m.cited > 1 ? "s" : ""}`} />
        ))}
      </div>
    </section>
  );
}
