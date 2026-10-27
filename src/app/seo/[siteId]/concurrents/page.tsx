import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ComparisonView } from "@/components/seo/concurrents/comparison-view";
import { ConcurrentsControls } from "@/components/seo/concurrents/controls";
import { DiscoveryView } from "@/components/seo/concurrents/discovery-view";
import { DomainViewPanel } from "@/components/seo/concurrents/domain-view-panel";
import { rankingsEmptyKind } from "@/components/seo/concurrents/empty-logic";
import { NoRankings } from "@/components/seo/concurrents/empty-states";
import { KeywordGapPanel } from "@/components/seo/concurrents/gap-panel";
import { parseConcurrentsParams } from "@/components/seo/concurrents/params";
import { ConcurrentsTabsNav } from "@/components/seo/concurrents/tabs-nav";
import { VariationsView } from "@/components/seo/concurrents/variations-view";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { isDataForSeoConfigured } from "@/lib/dataforseo/config";
import { loadCompetitorsContext, loadComparison, loadDiscovery, loadTrackedQueries, loadVariations } from "@/lib/seo/competitors-data";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";

export const metadata: Metadata = { title: "Concurrents" };
// Les relevés changent chaque semaine : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoCompetitorsPage({ params, searchParams }: PageProps<"/seo/[siteId]/concurrents">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const state = parseConcurrentsParams(search);

  const context = await loadCompetitorsContext(siteId, { device: state.appareil });
  if (!context) notFound();

  const { site, competitors } = context;
  const onRankings = state.vue === "comparaison" || state.vue === "decouverte" || state.vue === "variations";
  const emptyKind = rankingsEmptyKind(context, { dataForSeoConfigured: isDataForSeoConfigured() });

  // Variations : le domaine demandé s'il est le site ou un concurrent suivi, sinon le premier concurrent, sinon le site.
  const known = [site.domain, ...competitors.map((c) => c.domain)];
  const variationsDomain = state.domaine && known.includes(state.domaine) ? state.domaine : (competitors[0]?.domain ?? site.domain);

  let content;
  if (onRankings && emptyKind) {
    content = <NoRankings siteId={siteId} kind={emptyKind} trackedKeywords={context.trackedKeywords} deviceLabel={RANK_DEVICE_LABELS[context.device]} />;
  } else if (state.vue === "comparaison") {
    const report = await loadComparison(siteId, { device: context.device, weeks: state.semaines });
    content = <ComparisonView siteId={siteId} context={context} report={report} />;
  } else if (state.vue === "decouverte") {
    const report = await loadDiscovery(siteId, { device: context.device, windowDays: state.fenetre, showGeneric: state.generiques });
    content = <DiscoveryView siteId={siteId} state={state} report={report} />;
  } else if (state.vue === "variations") {
    const report = await loadVariations(siteId, { device: context.device, windowDays: state.fenetre, domain: variationsDomain });
    content = <VariationsView key={`${report.domain}-${report.windowDays}-${report.device}`} report={report} />;
  } else if (state.vue === "domaine") {
    content = <DomainViewPanel siteId={siteId} site={site} competitors={competitors} initialDomain={state.domaine ?? undefined} />;
  } else {
    const trackedQueries = await loadTrackedQueries(siteId);
    content = <KeywordGapPanel siteId={siteId} site={site} competitors={competitors} trackedQueries={trackedQueries} />;
  }

  return (
    <div className="min-w-0 space-y-5 p-4 md:p-6">
      <SectionHeader title="Concurrents" description={`Comparez ${site.domain} aux sites qui occupent les mêmes résultats Google.`} />
      <ConcurrentsTabsNav siteId={siteId} state={state} />
      <ConcurrentsControls siteId={siteId} state={state} context={context} variationsDomain={variationsDomain} />
      {content}
    </div>
  );
}
