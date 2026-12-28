import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { ComparisonView } from "@/components/seo/concurrents/comparison-view";
import { CompetitorHistoryView } from "@/components/seo/concurrents/history-view";
import { ConcurrentsControls } from "@/components/seo/concurrents/controls";
import { DiscoveryView } from "@/components/seo/concurrents/discovery-view";
import { DomainViewPanel } from "@/components/seo/concurrents/domain-view-panel";
import { rankingsEmptyKind } from "@/components/seo/concurrents/empty-logic";
import { NoRankings } from "@/components/seo/concurrents/empty-states";
import { KeywordGapPanel } from "@/components/seo/concurrents/gap-panel";
import { CompetitorPagesView } from "@/components/seo/concurrents/pages-view";
import { parseConcurrentsParams, type ConcurrentView } from "@/components/seo/concurrents/params";
import { ConcurrentsTabsNav } from "@/components/seo/concurrents/tabs-nav";
import { VariationsView } from "@/components/seo/concurrents/variations-view";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { PageShell } from "@/components/ui/page-shell";
import { isDataForSeoConfigured } from "@/lib/dataforseo/config";
import { isCompetitorHistoryAutoEnabled, loadCompetitorHistory } from "@/lib/seo/competitors-history";
import { loadCompetitorNewPages } from "@/lib/seo/competitors-pages";
import { loadCompetitorsContext, loadComparison, loadDiscovery, loadTrackedQueries, loadVariations } from "@/lib/seo/competitors-data";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";

export const metadata: Metadata = { title: "Concurrents" };
// Les relevés changent chaque semaine : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/** Une phrase par vue : ce qu'elle montre et quoi en faire. */
const VIEW_HELP: Record<ConcurrentView, string> = {
  comparaison: "Qui est le plus visible sur vos mots-clés suivis ? Comparez, puis regardez « Écart de mots-clés » pour trouver quoi travailler.",
  decouverte: "Les sites qui occupent vos résultats Google sans que vous les suiviez encore. Ajoutez les vrais concurrents à votre liste.",
  variations: "Les mots-clés gagnés, perdus, montés ou descendus. Commencez par les pertes.",
  domaine: "La fiche d'un site : ses pages et ses mots-clés les plus forts. L'analyse est payante, le coût s'affiche avant de lancer.",
  ecart: "Les mots-clés où vos concurrents apparaissent et pas vous : autant d'idées de pages. Le coût s'affiche avant de lancer.",
  historique: "L'évolution mois après mois de votre site et de vos concurrents.",
  pages: "Ce que vos concurrents viennent de publier, pour ne pas vous laisser distancer.",
};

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

  // Une entrée par vue : ajouter une vue = une ligne ici (plus `CONCURRENT_VIEWS` et `TABS`).
  const VIEWS: Record<ConcurrentView, () => Promise<ReactNode>> = {
    comparaison: async () => <ComparisonView siteId={siteId} context={context} report={await loadComparison(siteId, { device: context.device, weeks: state.semaines })} />,
    decouverte: async () => (
      <DiscoveryView siteId={siteId} state={state} report={await loadDiscovery(siteId, { device: context.device, windowDays: state.fenetre, showGeneric: state.generiques })} />
    ),
    variations: async () => {
      const report = await loadVariations(siteId, { device: context.device, windowDays: state.fenetre, domain: variationsDomain });
      return <VariationsView key={`${report.domain}-${report.windowDays}-${report.device}`} report={report} />;
    },
    domaine: async () => <DomainViewPanel siteId={siteId} site={site} competitors={competitors} initialDomain={state.domaine ?? undefined} />,
    ecart: async () => <KeywordGapPanel siteId={siteId} site={site} competitors={competitors} trackedQueries={await loadTrackedQueries(siteId)} />,
    historique: async () => {
      const history = await loadCompetitorHistory(siteId);
      // Le relevé mensuel automatique (payant) n'est actif qu'avec SEO_COMPETITOR_HISTORY_AUTO=1 : l'écran le dit.
      return history ? <CompetitorHistoryView siteId={siteId} history={history} autoRefresh={isCompetitorHistoryAutoEnabled()} /> : notFound();
    },
    pages: async () => {
      const report = await loadCompetitorNewPages(siteId);
      return report ? <CompetitorPagesView siteId={siteId} report={report} /> : notFound();
    },
  };

  const content =
    onRankings && emptyKind ? (
      <NoRankings siteId={siteId} kind={emptyKind} trackedKeywords={context.trackedKeywords} deviceLabel={RANK_DEVICE_LABELS[context.device]} />
    ) : (
      await VIEWS[state.vue]()
    );

  return (
    <PageShell size="wide" className="gap-5 md:gap-5">
      <SectionHeader title="Concurrents" description={`Comparez ${site.domain} aux sites qui occupent les mêmes résultats Google.`} />
      <div className="min-w-0 space-y-2">
        <ConcurrentsTabsNav siteId={siteId} state={state} />
        <p className="text-sm text-pretty text-muted-foreground">{VIEW_HELP[state.vue]}</p>
      </div>
      <ConcurrentsControls siteId={siteId} state={state} context={context} variationsDomain={variationsDomain} />
      {content}
    </PageShell>
  );
}
