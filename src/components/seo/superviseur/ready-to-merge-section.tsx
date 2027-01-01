import { GitMerge } from "lucide-react";
import { PublicationGateBanner } from "@/components/seo/publication/publication-gate-banner";
import { extractPublicationGateReport } from "@/components/seo/publication/publication-gate-logic";
import { Button } from "@/components/ui/button";
import { READY_TO_MERGE_STEPS } from "./logic";
import { TrackingLinks } from "./tracking-links";
import type { RecommendationDto } from "./types";

/** Section mise en évidence des recommandations « Prêtes à fusionner » : ce qu'il reste à faire, puis une ligne par recommandation. */
export function ReadyToMergeSection({ items, onOpenDetail }: { items: RecommendationDto[]; onOpenDetail: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="ready-to-merge-title" className="min-w-0 space-y-3 rounded-xl border border-ok bg-ok/10 p-4">
      <h2 id="ready-to-merge-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <GitMerge className="size-5 shrink-0 text-ok" aria-hidden />
        Prêt à fusionner ({items.length})
      </h2>
      <div>
        <h3 className="text-sm font-medium">Ce que vous avez à faire</h3>
        <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-muted-foreground">
          {READY_TO_MERGE_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
      {items.some((i) => i.integrationBranch) && <p className="text-sm text-muted-foreground">Le site de test est construit depuis la branche d&apos;intégration.</p>}
      <ul className="space-y-2">
        {items.map((item) => {
          const gate = extractPublicationGateReport(item);
          return (
            <li key={item.id} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3">
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-xs text-muted-foreground">{item.site?.name ?? item.siteId}</p>
                  <p className="text-sm font-medium break-words">{item.title}</p>
                  <TrackingLinks rec={item} />
                </div>
                <Button type="button" variant="outline" className="shrink-0 self-start sm:self-center" onClick={() => onOpenDetail(item.id)}>
                  Voir le détail
                  <span className="sr-only"> : {item.title}</span>
                </Button>
              </div>
              {gate && <PublicationGateBanner report={gate} compact />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
