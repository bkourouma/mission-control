"use client";

import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import { DeviceBadge } from "@/components/seo/rank/cells";
import { EstimationNote } from "@/components/seo/rank/estimation-note";
import type { ChartMarker } from "@/components/seo/ui/chart-math";
import { SectionHeader } from "@/components/seo/ui/section-header";
import type { KeywordAdminView } from "@/lib/seo/rank-keyword-admin";
import type { OverviewView, RankContext } from "@/lib/seo/rank-metrics-types";
import { KeywordsTable } from "./keywords-table";
import { ManagePanel } from "./manage-panel";
import { OrphansPanel } from "./orphans-panel";
import { OverviewCharts } from "./overview-charts";
import { ProposalsPanel } from "./proposals-panel";
import { RetiredPanel } from "./retired-panel";

/**
 * Corps de l'écran « Vue d'ensemble » (sous les bandeaux, la barre de réglages et l'éventuel écran vide) :
 * courbes, propositions de l'Agent SEO, tableau des mots-clés, mots-clés retirés, gestion et mots-clés hérités.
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
          {view.excludedCount ? <p className="text-xs text-muted-foreground">Dernier relevé : {excludedLabel(view.excludedCount)}.</p> : null}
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

      {!readOnly || view.proposals.length > 0 || admin.refusedProposals.length > 0 ? (
        <ProposalsPanel siteId={context.site.id} proposals={view.proposals} rejected={admin.refusedProposals} tracked={context.trackedKeywords} maxKeywords={admin.maxKeywords} readOnly={readOnly} />
      ) : null}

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

      <RetiredPanel siteId={context.site.id} retired={admin.retired} tracked={context.trackedKeywords} maxKeywords={admin.maxKeywords} readOnly={readOnly} />

      {!readOnly ? <OrphansPanel siteId={context.site.id} orphans={admin.orphans} maxKeywords={admin.maxKeywords} /> : null}

      {!readOnly ? <ManagePanel siteId={context.site.id} tracked={context.trackedKeywords} maxKeywords={admin.maxKeywords} trackedPlaces={admin.tracked} sitePlace={admin.sitePlace} budget={admin.addCost} defaultOpen={noKeywords} /> : null}
    </div>
  );
}
