import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AnnotationsPanel, annotationsToChartMarkers, mergeChartMarkers } from "@/components/seo/annotations";
import { weeksMarkerRange } from "@/components/seo/positions/overview/markers-range";
import { RankMethodBreakNotice } from "@/components/seo/positions/method-break-notice";
import { OverviewScreen } from "@/components/seo/positions/overview/overview-screen";
import { ReleasesPanel } from "@/components/seo/positions/releases";
import { RankSettingsBar } from "@/components/seo/rank/settings-bar";
import { RankBanners, RankEmptyState } from "@/components/seo/rank/state";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { annotationsWindow, loadChartAnnotations } from "@/lib/seo/annotations";
import { safeTaskMarkers } from "@/lib/seo/dashboard";
import { loadKeywordAdmin } from "@/lib/seo/rank-keyword-admin";
import { overviewStraddlesRankBreak, RANK_METHOD_MARKERS } from "@/lib/seo/rank-method";
import { loadOverviewView, loadRankContext } from "@/lib/seo/rank-queries";
import { loadReleaseCheckups } from "@/lib/seo/releases/view";

export const metadata: Metadata = { title: "Positions — Vue d'ensemble" };
// Les relevés changent chaque semaine et les décisions à chaque clic : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

// L'en-tête « Positions » et la barre de sous-onglets viennent de positions/layout.tsx.
export default async function SeoPositionsOverviewPage({ params, searchParams }: PageProps<"/seo/[siteId]/positions/vue-ensemble">) {
  const { siteId } = await params;
  const search = await searchParams;
  const ctx = await loadRankContext(siteId, search);
  if (!ctx) notFound();
  // La vue est lue même quand un écran vide s'affiche : les lignes « pas encore relevé », les propositions et la gestion restent utiles.
  const [view, admin] = await Promise.all([loadOverviewView(ctx), loadKeywordAdmin(ctx.site.id)]);

  // Repères des tâches faites, sur l'étendue des semaines de la courbe (lecture jamais bloquante).
  const range = weeksMarkerRange(view.series);
  const [taskMarkers, annotations, releases] = await Promise.all([
    range ? safeTaskMarkers(ctx.site.id, range) : Promise.resolve([]),
    // Annotations (manuelles, « tous les sites », automatiques) : lecture jamais bloquante, fenêtre plus large que la courbe
    // pour que ce qui vient d'être ajouté reste visible dans la liste.
    loadChartAnnotations(ctx.site.id, annotationsWindow(range)),
    // Suivi des mises en ligne (ne lève jamais).
    loadReleaseCheckups(ctx.site.id),
  ]);
  const markers = mergeChartMarkers(taskMarkers, annotationsToChartMarkers(annotations), RANK_METHOD_MARKERS);

  return (
    <div className="min-w-0 space-y-6">
      <SectionHeader as="h2" title="Vue d'ensemble" description={`Où ${ctx.site.domain} apparaît dans Google sur ses mots-clés suivis, et qui est classé à sa place.`} />
      <RankBanners context={ctx} />
      <RankSettingsBar context={ctx} />
      <RankEmptyState context={ctx} onOverview />
      <RankMethodBreakNotice show={overviewStraddlesRankBreak(view, ctx.settings.period.compare)} />
      <OverviewScreen context={ctx} view={view} admin={admin} markers={markers} />
      <ReleasesPanel siteId={ctx.site.id} releases={releases} readOnly={ctx.site.archived} />
      <AnnotationsPanel siteId={ctx.site.id} annotations={annotations} readOnly={ctx.site.archived} />
    </div>
  );
}
