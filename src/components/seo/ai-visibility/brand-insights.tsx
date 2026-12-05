import type { ModelBrandInsight } from "@/lib/seo/ai-visibility/types";
import type { VisibilityModelDto } from "@/lib/seo/ai-visibility/api-types";
import { InfoTip } from "../ui/info-tip";
import { answersLabel, formatAverageRank, modelLabelOf } from "./logic";

/** Rang moyen de la marque et répartition des tonalités ESTIMÉES, par modèle. Accepte l'absence de données (anciens relevés). */
export function BrandInsights({ insights, models }: { insights: ModelBrandInsight[]; models: VisibilityModelDto[] }) {
  const hasData = insights.some((i) => i.rankedAnswers > 0 || i.sentiments.positive + i.sentiments.neutral + i.sentiments.negative > 0);
  return (
    <section aria-labelledby="visibility-insights" className="relative rounded-xl border border-border bg-card p-4">
      <h2 id="visibility-insights" className="flex items-center gap-1 text-base font-semibold">
        Rang et tonalité estimée par modèle
        <InfoTip
          label="rang et tonalité"
          text="Le rang indique votre place parmi les marques nommées dans le texte d'une réponse (1 : vous êtes nommé en premier, concurrents suivis compris). La tonalité est une estimation automatique des phrases qui parlent de votre site : elle sert de repère, pas de mesure."
        />
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Seules comptent les réponses qui nomment votre site dans leur texte.</p>
      {!hasData ? (
        <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          Pas encore de rang ni de tonalité : ces informations apparaissent après un relevé où votre site est nommé dans le texte d&apos;une réponse. Les relevés précédents n&apos;en contiennent pas.
        </p>
      ) : (
        <div tabIndex={0} role="region" aria-label="Rang et tonalité par modèle (défilable)" className="overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
          <table className="w-full min-w-[30rem] border-collapse text-sm">
            <caption className="sr-only">Rang moyen de votre site et répartition des tonalités estimées, pour chaque modèle d&apos;IA</caption>
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Modèle
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Rang moyen
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Tonalité estimée positive
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Neutre
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Négative
                </th>
              </tr>
            </thead>
            <tbody>
              {insights.map((i) => (
                <tr key={i.model} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {modelLabelOf(models, i.model)}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatAverageRank(i.averageRank)}
                    {i.rankedAnswers > 0 && <span className="block text-xs text-muted-foreground">{answersLabel(i.rankedAnswers)}</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{i.sentiments.positive}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{i.sentiments.neutral}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{i.sentiments.negative}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
