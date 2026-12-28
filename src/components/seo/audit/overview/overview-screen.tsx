import { SectionHeader, formatCount } from "@/components/seo/ui";
import { Alert } from "@/components/ui/alert";
import { problemsHref } from "../problems/problems-logic";
import { DistributionBars } from "../distribution-bars";
import { FailedAuditState, NoAuditState, PurgedAuditState } from "../empty-states";
import { ProblemsCsvLink, PrintSummaryLink } from "../export-links";
import { PartialAuditBanner } from "../partial-audit-banner";
import { ReportCards } from "../report-cards";
import { ScorePair } from "../score-pair";
import { ScoreTrend } from "../score-trend";
import { SeverityCounters } from "../severity-counters";
import { TopIssues } from "../top-issues";
import { LINKS_TRUNCATED_NOTE, NULL_SCORE_EXPLANATION, formatAuditDateTime, issueHref, reportHref, type OverviewBody, type OverviewDataView } from "./overview-logic";

/** Précision affichée sous les compteurs : ce sont des occurrences, pas des pages. */
export const OCCURRENCES_NOTE = "Les compteurs comptent les occurrences : une même page peut être touchée plusieurs fois par un contrôle.";

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/** Contenu de la Vue d'ensemble avec les données du dernier audit réussi (composant serveur, props sérialisables). */
function OverviewData({ siteId, data }: { siteId: string; data: OverviewDataView }) {
  const scoreMissing = data.score === null;
  return (
    <div className="min-w-0 space-y-6">
      <SectionHeader
        as="h2"
        title="Santé du site"
        description="Résultat du dernier audit terminé."
        actions={
          <>
            <ProblemsCsvLink siteId={siteId} auditId={data.auditId} />
            <PrintSummaryLink siteId={siteId} auditId={data.auditId} />
          </>
        }
      />

      <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
        <section aria-label="Scores du site" className="flex min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card p-4">
          <ScorePair
            score={data.score}
            previousScore={data.previousScore}
            optimizationScore={data.optimizationScore}
            previousOptimizationScore={data.previousOptimizationScore}
            hasPrevious={data.hasPrevious}
            size="md"
          />
          {scoreMissing && <p className="max-w-xs text-center text-xs text-muted-foreground">{NULL_SCORE_EXPLANATION}</p>}
        </section>
        <div className="flex min-w-0 flex-col gap-3">
          <SeverityCounters counts={data.counts} hrefFor={(severity) => problemsHref(siteId, { severity })} />
          <p className="text-xs text-muted-foreground">Touchez un compteur pour voir les problèmes correspondants. {OCCURRENCES_NOTE}</p>
          <dl aria-label="Résumé de l'audit" className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
            <SummaryItem label="Pages explorées" value={formatCount(data.pagesCrawled)} />
            <SummaryItem label="Date de l'audit" value={formatAuditDateTime(data.finishedAt)} />
            <SummaryItem label="Durée" value={data.duration ?? "—"} />
          </dl>
        </div>
      </div>

      {data.linksTruncated && (
        <div role="note">
          <Alert variant="info" role="none">
            {LINKS_TRUNCATED_NOTE}
          </Alert>
        </div>
      )}
      <PartialAuditBanner notice={data.partialAudit} />

      <TopIssues siteId={siteId} issues={data.issues} limit={10} hrefFor={(checkId) => issueHref(siteId, checkId)} />

      <section className="space-y-3" aria-label="Évolution du score">
        <SectionHeader as="h2" title="Évolution du score" description="Score de santé de chaque audit terminé." />
        <ScoreTrend points={data.scorePoints} />
      </section>

      <section className="@container space-y-3" aria-label="Répartitions">
        <SectionHeader as="h2" title="Répartitions" description="Comment se répartissent les pages explorées." />
        <div className="grid min-w-0 gap-3 @2xl:grid-cols-3">
          {data.distributions.map((d) => (
            <DistributionBars key={d.id} distribution={d} />
          ))}
        </div>
      </section>

      <section className="space-y-3" aria-label="Rapports">
        <SectionHeader as="h2" title="Rapports" description="Lisez l'audit par sujet. Cliquez sur un rapport pour voir le détail." />
        <ReportCards reports={data.reports} checksMeaning="avec-problemes" hrefFor={(id) => reportHref(siteId, id)} />
      </section>
    </div>
  );
}

/** Ce qui s'affiche sous le panneau d'audit : un état (aucun audit, purgé, échec, erreur) ou les données. */
export function OverviewScreen({ siteId, body }: { siteId: string; body: OverviewBody }) {
  switch (body.kind) {
    case "none":
      return <NoAuditState />;
    case "purged":
      return <PurgedAuditState />;
    case "failed":
      return <FailedAuditState message={body.message} />;
    case "error":
      return (
        <Alert variant="error">{body.message}</Alert>
      );
    case "data":
      return <OverviewData siteId={siteId} data={body.data} />;
  }
}
