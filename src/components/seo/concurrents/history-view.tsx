"use client";

/**
 * Onglet « Historique » : une carte par domaine (le site en premier), avec une courbe par indicateur dès deux mois relevés.
 * Avec un seul mois : les valeurs du mois, sans courbe ni flèche de tendance.
 */
import { useId } from "react";
import Link from "next/link";
import { History } from "lucide-react";
import { InfoTip, SectionHeader, TrendChart } from "@/components/seo/ui";
import { formatCount } from "@/components/seo/ui/format";
import { monthLabel, type DomainHistory } from "@/lib/seo/competitors-history-logic";
import type { CompetitorHistory } from "@/lib/seo/competitors-history";
import { competitorsSettingsHref, domainViewHref } from "./empty-logic";
import { firstReadingText, HISTORY_ESTIMATE_NOTE, HISTORY_METRICS, latestValue, metricSeries, metricSummary, type HistoryMetric } from "./history-logic";

const linkClass = "inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10";

function MetricValue({ history, metric }: { history: DomainHistory; metric: HistoryMetric }) {
  const last = latestValue(history, metric.key);
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <dt className="flex items-center gap-1 text-xs text-muted-foreground">
        {metric.label}
        <InfoTip label={`Aide : ${metric.label}`} text={metric.help} />
      </dt>
      <dd className="text-base font-semibold tabular-nums">{last ? formatCount(last.value) : "—"}</dd>
    </div>
  );
}

function MetricCurve({ history, metric }: { history: DomainHistory; metric: HistoryMetric }) {
  const summaryId = useId();
  const series = metricSeries(history, metric);
  const last = latestValue(history, metric.key);
  return (
    <div className="space-y-1 rounded-lg border border-border/60 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
          {metric.label}
          <InfoTip label={`Aide : ${metric.label}`} text={metric.help} />
        </h4>
        <span className="text-sm font-semibold tabular-nums">{last ? formatCount(last.value) : "—"}</span>
      </div>
      <p id={summaryId} className="sr-only">
        {metricSummary(history, metric)}
      </p>
      {series.length > 0 ? (
        <div role="group" aria-label={`Courbe : ${metric.label}`} aria-describedby={summaryId}>
          <TrendChart series={series} height={130} showPrevious={false} stepLabel="par mois" formatValue={(v) => formatCount(v)} emptyLabel="Aucune donnée." />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{last ? `Une seule valeur relevée (${monthLabel(last.month)}) : la courbe apparaîtra avec la suivante.` : "Aucune valeur relevée pour cet indicateur."}</p>
      )}
    </div>
  );
}

/** Texte du relevé mensuel : n'est promis automatique que s'il est activé (il est payant). */
export const AUTO_OFF_NOTE = "Un point est ajouté à chaque consultation de la vue d'un domaine (votre site ou un concurrent). Le relevé mensuel automatique, qui couvrirait votre site et ses concurrents, est désactivé (il est payant : 1 $ au plus par passage).";

function DomainCard({ history, autoRefresh }: { history: DomainHistory; autoRefresh: boolean }) {
  const titleId = useId();
  const first = firstReadingText(history);
  return (
    <section aria-labelledby={titleId} className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={titleId} className="text-sm font-semibold break-all">
          {history.domain}
        </h3>
        {history.isSite && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">votre site</span>}
        <span className="text-xs text-muted-foreground">
          {history.points.length === 0 ? "aucun mois relevé" : history.points.length === 1 ? "1 mois relevé" : `${history.points.length} mois relevés`}
        </span>
      </div>
      {history.points.length === 0 && <p className="text-sm text-muted-foreground">Pas encore de relevé pour ce domaine : il apparaîtra à la prochaine consultation de sa vue d&apos;un domaine{autoRefresh ? " ou au prochain relevé mensuel, qui couvre votre site et ses concurrents" : ""}.</p>}
      {first && (
        <>
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">{first}</p>
          <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {HISTORY_METRICS.map((m) => (
              <MetricValue key={m.key} history={history} metric={m} />
            ))}
          </dl>
        </>
      )}
      {history.hasTrend && (
        <div className="grid gap-3 sm:grid-cols-2">
          {HISTORY_METRICS.map((m) => (
            <MetricCurve key={m.key} history={history} metric={m} />
          ))}
        </div>
      )}
    </section>
  );
}

function EmptyHistory({ siteId, autoRefresh }: { siteId: string; autoRefresh: boolean }) {
  return (
    <section role="status" className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center">
      <span className="text-muted-foreground" aria-hidden>
        <History className="size-6" />
      </span>
      <h2 className="text-sm font-semibold">Aucun historique pour le moment</h2>
      <div className="max-w-md space-y-2 text-sm text-muted-foreground">
        <p>
          L&apos;historique se remplit à chaque consultation de « Vue d&apos;un domaine » pour votre site ou l&apos;un de ses concurrents suivis{autoRefresh ? ", et une fois par mois automatiquement" : ""}. Il garde, mois par mois, le trafic estimé, les
          mots-clés classés et les domaines référents.
        </p>
        <p>
          <Link href={domainViewHref(siteId)} className={linkClass}>
            Ouvrir la vue d&apos;un domaine
          </Link>
        </p>
      </div>
    </section>
  );
}

/** `autoRefresh` : relevé mensuel automatique activé (défaut : désactivé, le plus prudent). */
export function CompetitorHistoryView({ siteId, history, autoRefresh = false }: { siteId: string; history: CompetitorHistory; autoRefresh?: boolean }) {
  const onlySite = history.domains.length <= 1;
  return (
    <div className="space-y-4">
      <SectionHeader as="h2" title="Historique mensuel" description="Un relevé par mois et par domaine, pour suivre l'évolution de votre site et de ses concurrents suivis." />
      {history.hasAny ? history.domains.map((d) => <DomainCard key={d.domain} history={d} autoRefresh={autoRefresh} />) : <EmptyHistory siteId={siteId} autoRefresh={autoRefresh} />}
      {onlySite && (
        <p className="text-sm text-muted-foreground">
          Aucun concurrent n&apos;est suivi pour ce site.{" "}
          <Link href={competitorsSettingsHref(siteId)} className={linkClass}>
            Ajouter des concurrents
          </Link>
        </p>
      )}
      {!autoRefresh && <p className="text-xs text-muted-foreground">{AUTO_OFF_NOTE}</p>}
      <p className="text-xs text-muted-foreground">{HISTORY_ESTIMATE_NOTE}</p>
    </div>
  );
}
