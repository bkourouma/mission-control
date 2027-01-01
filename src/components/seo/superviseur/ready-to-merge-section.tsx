import { GitMerge } from "lucide-react";
import { PublicationGateBanner } from "@/components/seo/publication/publication-gate-banner";
import { extractPublicationGateReport } from "@/components/seo/publication/publication-gate-logic";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { READY_TO_MERGE_STEPS } from "./logic";
import { TrackingLinks } from "./tracking-links";
import type { RecommendationDto } from "./types";

/**
 * Section mise en évidence des recommandations « Prêtes à fusionner » : les recommandations, ce que la fusion provoque,
 * puis ce qu'il reste à faire.
 */
export function ReadyToMergeSection({ items, onOpenDetail }: { items: RecommendationDto[]; onOpenDetail: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="ready-to-merge-title" className="min-w-0 space-y-3 rounded-xl border border-success/50 bg-card p-4">
      <h2 id="ready-to-merge-title" className="type-section-title flex items-center gap-2">
        <GitMerge className="size-5 shrink-0 text-success" aria-hidden />
        Prêt à fusionner ({items.length})
      </h2>
      <Alert variant="warning" role="none" title="Fusionner, c'est mettre en ligne">
        La modification rejoint la branche principale du site. Si le site se déploie automatiquement depuis cette branche, elle part
        aussitôt sur le site en production ; sinon, il vous reste à le déployer.
      </Alert>
      <ul className="divide-y divide-border">
        {items.map((item) => {
          const gate = extractPublicationGateReport(item);
          return (
            <li key={item.id} className="min-w-0 space-y-2 py-3">
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="type-caption text-muted-foreground">{item.site?.name ?? item.siteId}</p>
                  <p className="type-card-title break-words">{item.title}</p>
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
      <div className="rounded-lg bg-surface-sunken p-3">
        <h3 className="type-card-title">Ce que vous avez à faire</h3>
        <ol className="type-body mt-1 list-decimal space-y-0.5 pl-5 text-muted-foreground">
          {READY_TO_MERGE_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {items.some((i) => i.integrationBranch) && (
          <p className="type-caption mt-2 text-muted-foreground">Le site de test est construit depuis la branche d&apos;intégration.</p>
        )}
      </div>
    </section>
  );
}
