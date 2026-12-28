import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { cn } from "@/lib/utils";
import type { SpeedRecommendation } from "@/lib/seo/audit/types-speed";
import { formatGain, sortRecommendations, splitDescription } from "./speed-logic";

function Item({ rec, rank }: { rec: SpeedRecommendation; rank: number }) {
  const { head, tail } = splitDescription(rec.description);
  const gain = formatGain(rec.estimatedGain);
  return (
    <li className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="min-w-0 text-sm font-medium">
          <span className="mr-2 text-muted-foreground tabular-nums">{rank}.</span>
          {rec.title}
        </h4>
        <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{gain}</span>
      </div>
      <p className="text-sm text-muted-foreground">
        {head}
        {tail && "…"}
      </p>
      {tail && (
        <details className="text-sm text-muted-foreground">
          <summary className="inline-flex min-h-6 cursor-pointer items-center text-xs font-medium text-foreground underline-offset-2 hover:underline pointer-coarse:min-h-10">
            Lire la suite
          </summary>
          <p className="mt-1">…{tail}</p>
        </details>
      )}
    </li>
  );
}

/** Recommandations de Google, triées par gain décroissant. Les premières sont visibles ; « Voir tout » déplie les autres (sans JavaScript). */
export function RecommendationsList({
  recommendations,
  limit = 10,
  title = "Quoi améliorer, par priorité",
  className,
}: {
  recommendations: SpeedRecommendation[];
  /** Nombre de recommandations visibles avant « Voir tout » (défaut 10). */
  limit?: number;
  title?: string;
  className?: string;
}) {
  const sorted = sortRecommendations(recommendations);
  const max = Math.max(1, Math.floor(limit));
  const visible = sorted.slice(0, max);
  const rest = sorted.slice(max);

  return (
    <section className={cn(SEO_CHART_VARS, "relative flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4", className)}>
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {sorted.length > 0 && <p className="text-xs text-muted-foreground">Commencez par le premier : c&apos;est celui qui fait gagner le plus. À transmettre à la personne qui gère votre site.</p>}
      </div>
      {sorted.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          Aucune recommandation : bravo.
        </p>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border">
            {visible.map((rec, i) => (
              <Item key={rec.id} rec={rec} rank={i + 1} />
            ))}
          </ul>
          {rest.length > 0 && (
            <details>
              <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-md text-xs font-medium text-foreground underline-offset-2 hover:underline pointer-coarse:min-h-10">
                Voir tout ({sorted.length})
              </summary>
              <ul className="mt-2 flex flex-col divide-y divide-border">
                {rest.map((rec, i) => (
                  <Item key={rec.id} rec={rec} rank={max + i + 1} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
