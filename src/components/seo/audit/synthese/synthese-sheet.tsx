import type { ReactNode } from "react";
import { formatCount } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { DistributionBars } from "../distribution-bars";
import { newCountText, pagesText, rowReportLabel } from "../issues-logic";
import { PartialAuditBanner } from "../partial-audit-banner";
import { ReportCards } from "../report-cards";
import { ScorePair } from "../score-pair";
import { SeverityBadge } from "../severity-badge";
import { SeverityCounters } from "../severity-counters";
import { averageScoreText, formatSyntheseDate, generatedAtText, goodShareText, optimizationScoreNote, pagesVariationText, scoreNote, summaryTopIssues, type SyntheseView } from "./synthese-logic";

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 break-inside-avoid space-y-3", className)} aria-label={title}>
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/**
 * Feuille de synthèse de l'audit, lisible sur papier A4 (fond clair, sauts de page propres). Composant serveur :
 * toutes les données arrivent déjà lues et sérialisées dans `view`.
 */
export function SyntheseSheet({ view, className }: { view: SyntheseView; className?: string }) {
  const top = summaryTopIssues(view.topIssues, 10);
  const hasPrevious = view.previousScore !== null || view.previousPagesCrawled !== null;

  return (
    <article className={cn("mx-auto w-full max-w-4xl min-w-0 space-y-6 print:max-w-none print:bg-white print:text-black", className)}>
      <header className="break-inside-avoid border-b border-border pb-4">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Synthèse de l&apos;audit technique</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words">{view.domain}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {view.siteName && view.siteName !== view.domain ? `${view.siteName} · ` : ""}
          Audit du {formatSyntheseDate(view.auditDate)}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">{generatedAtText(view.generatedAt)}</p>
      </header>

      <PartialAuditBanner notice={view.partialAudit} />

      <Section title="Santé du site">
        <div className="grid gap-4 rounded-xl border border-border bg-card p-4">
          <ScorePair
            score={view.score}
            previousScore={view.previousScore}
            optimizationScore={view.optimizationScore}
            previousOptimizationScore={view.previousOptimizationScore}
            hasPrevious={hasPrevious}
            size="md"
            showTip={false}
            className="mx-auto"
          />
          <div className="min-w-0 space-y-2 text-sm">
            <p>{scoreNote(view.score)}</p>
            {view.optimizationScore !== null && <p>{optimizationScoreNote(view.optimizationScore)}</p>}
            <p>
              <span className="text-2xl font-semibold tabular-nums">{formatCount(view.pagesCrawled)}</span>{" "}
              <span className="text-muted-foreground">{view.pagesCrawled > 1 ? "pages explorées" : "page explorée"}</span>
            </p>
            <p className="text-xs text-muted-foreground">{pagesVariationText(view.pagesCrawled, view.previousPagesCrawled)}</p>
          </div>
        </div>
      </Section>

      <Section title="Problèmes par niveau">
        <SeverityCounters counts={view.counts} />
        {view.linksTruncated && (
          <p className="rounded-lg border border-high/40 bg-high/5 p-3 text-xs">
            Les contrôles de liens sont à lire avec prudence : le robot a plafonné le nombre de liens relevés sur certaines pages.
          </p>
        )}
      </Section>

      <Section title="Principaux problèmes">
        {top.length === 0 ? (
          <p className="rounded-lg bg-ok/10 px-3 py-4 text-sm text-ok">Aucun problème détecté sur cet audit.</p>
        ) : (
          <ol className="divide-y divide-border rounded-xl border border-border bg-card">
            {top.map((i, n) => (
              <li key={i.checkId} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm break-inside-avoid">
                <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">{n + 1}.</span>
                <SeverityBadge severity={i.severity} />
                <span className="min-w-0 flex-1 basis-48 font-medium break-words">{i.label}</span>
                <span className="text-xs text-muted-foreground">{rowReportLabel(i)}</span>
                <span className="text-xs tabular-nums">{pagesText(i)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">Nouveaux : {newCountText(i)}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Rapports thématiques">
        <ReportCards reports={view.reports} checksMeaning="avec-problemes" showTip={false} />
      </Section>

      <Section title="Temps de réponse">
        <DistributionBars distribution={view.responseTime} showTip={false} />
      </Section>

      {view.speed.length > 0 && (
        <Section title="Vitesse de chargement">
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Appareil</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Pages mesurées</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Bonnes pages</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Note moyenne</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {view.speed.map((r) => (
                  <tr key={r.device}>
                    <th scope="row" className="px-4 py-2 text-left font-medium">{r.device}</th>
                    <td className="px-4 py-2 text-right tabular-nums">{formatCount(r.measuredPages)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{goodShareText(r.goodShare)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{averageScoreText(r.averageLabScore)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <footer className="border-t border-border pt-3 text-xs text-muted-foreground">{generatedAtText(view.generatedAt)}</footer>
    </article>
  );
}
