"use client";

import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import { DeviceBadge } from "@/components/seo/rank/cells";
import { EstimationNote } from "@/components/seo/rank/estimation-note";
import type { ChartMarker } from "@/components/seo/ui/chart-math";
import { formatShortDate } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { SectionHeader } from "@/components/seo/ui/section-header";
import type { KeywordAdminView } from "@/lib/seo/rank-keyword-admin";
import type { OverviewView, RankContext } from "@/lib/seo/rank-metrics-types";
import { KeywordsTable } from "./keywords-table";
import { DEFAULT_INDICATORS, INDICATOR_DEFS, effectiveIndicator, formatIndicator, indicatorSeries } from "./logic";
import { ManagePanel } from "./manage-panel";
import { OrphansPanel } from "./orphans-panel";
import { OverviewCharts } from "./overview-charts";
import { ProposalsPanel } from "./proposals-panel";
import { ReleveSection } from "./releve-section";
import { RetiredPanel } from "./retired-panel";

/**
 * Derniers chiffres connus (les mêmes indicateurs que les courbes proposées par défaut). Chaque valeur est datée : une semaine non mesurée
 * sort de la courbe, le dernier point n'est donc pas forcément celui du dernier relevé.
 */
export function KeyFigures({ view }: { view: Pick<OverviewView, "series" | "previousSeries" | "shareOfVoice"> }) {
  return (
    <section aria-label="Derniers chiffres clés" className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-3">
      {DEFAULT_INDICATORS.map((id, i) => {
        const indicator = effectiveIndicator(id, view.shareOfVoice.available);
        const def = INDICATOR_DEFS[indicator];
        const last = indicatorSeries(indicator, view.series, view.previousSeries)[0].points.at(-1);
        return (
          <KpiCard
            key={indicator}
            label={def.label}
            value={formatIndicator(indicator, last?.value ?? null)}
            help={def.hint}
            hint={last ? `Semaine du ${formatShortDate(last.date)}` : undefined}
            className={i === 2 ? "min-[360px]:col-span-2 lg:col-span-1" : undefined}
          />
        );
      })}
    </section>
  );
}

/**
 * Corps de l'écran « Vue d'ensemble » (sous les bandeaux, la barre de réglages et l'éventuel écran vide) :
 * chiffres clés, ajout de mots-clés, tableau, propositions de l'Agent SEO, courbes, relevés, mots-clés hérités et retirés.
 * `admin` vient de `loadKeywordAdmin` (retirés / propositions refusées / orphelins).
 * Site archivé : tout est en lecture seule.
 */
export function OverviewScreen({ context, view, admin, markers }: { context: RankContext; view: OverviewView; admin: KeywordAdminView; markers?: ChartMarker[] }) {
  const readOnly = context.site.archived;
  const noKeywords = context.empty === "no-keywords";
  const showCharts = context.empty === null;
  const showTable = !(noKeywords && view.rows.length === 0);

  return (
    <div className="min-w-0 space-y-6">
      {showCharts ? (
        <div className="min-w-0 space-y-2">
          <KeyFigures view={view} />
          {view.excludedCount ? <p className="type-caption text-muted-foreground">Dernier relevé : {excludedLabel(view.excludedCount)}.</p> : null}
        </div>
      ) : null}

      {!readOnly ? <ManagePanel siteId={context.site.id} tracked={context.trackedKeywords} maxKeywords={admin.maxKeywords} trackedPlaces={admin.tracked} sitePlace={admin.sitePlace} budget={admin.addCost} defaultOpen={noKeywords} /> : null}

      {showTable ? (
        <section aria-label="Mots-clés suivis" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
          <SectionHeader
            as="h2"
            title="Mots-clés suivis"
            description="Cliquez sur un mot-clé pour voir toutes ses colonnes, modifier ses étiquettes et sa page cible, ou le retirer."
            actions={<DeviceBadge device={view.device} />}
          />
          <KeywordsTable
            rows={view.rows}
            competitors={view.competitors}
            siteId={context.site.id}
            tagOptions={context.options.tags}
            readOnly={readOnly}
            domain={context.site.domain}
            device={view.device}
            asOf={view.asOf}
            sitePlaceName={context.site.placeName}
          />
        </section>
      ) : null}

      {!readOnly || view.proposals.length > 0 || admin.refusedProposals.length > 0 ? (
        <ProposalsPanel siteId={context.site.id} proposals={view.proposals} rejected={admin.refusedProposals} tracked={context.trackedKeywords} maxKeywords={admin.maxKeywords} readOnly={readOnly} />
      ) : null}

      {showCharts ? (
        <div className="min-w-0 space-y-2">
          <OverviewCharts
            series={view.series}
            previousSeries={view.previousSeries}
            compare={context.settings.period.compare && view.previousSeries.length > 0}
            shareOfVoice={{ ...view.shareOfVoice, siteId: context.site.id }}
            markers={markers}
          />
          <EstimationNote curve={view.ctrCurve} coverage={view.demandCoverage} />
        </div>
      ) : null}

      {!readOnly && context.trackedKeywords > 0 ? <ReleveSection siteId={context.site.id} /> : null}

      {!readOnly ? <OrphansPanel siteId={context.site.id} orphans={admin.orphans} maxKeywords={admin.maxKeywords} /> : null}

      <RetiredPanel siteId={context.site.id} retired={admin.retired} tracked={context.trackedKeywords} maxKeywords={admin.maxKeywords} readOnly={readOnly} />
    </div>
  );
}
