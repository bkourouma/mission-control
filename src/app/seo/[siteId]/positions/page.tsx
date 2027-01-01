import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LandscapeScreen } from "@/components/seo/positions/landscape/landscape-screen";
import { RankMethodBreakNotice } from "@/components/seo/positions/method-break-notice";
import { RankSettingsBar } from "@/components/seo/rank/settings-bar";
import { RankBanners, RankEmptyState } from "@/components/seo/rank/state";
import { landscapeStraddlesRankBreak } from "@/lib/seo/rank-method";
import { loadLandscapeView, loadRankContext } from "@/lib/seo/rank-queries";

export const metadata: Metadata = { title: "Paysage" };
// Les relevés changent chaque semaine : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoPositionsLandscapePage({ params, searchParams }: PageProps<"/seo/[siteId]/positions">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const context = await loadRankContext(siteId, search);
  if (!context) notFound();
  const view = context.empty ? null : await loadLandscapeView(context);

  return (
    <div className="min-w-0 space-y-6">
      <RankBanners context={context} />
      <RankSettingsBar context={context} />
      {view ? (
        <>
          <RankMethodBreakNotice show={landscapeStraddlesRankBreak({ ...view, previousPeriodEnd: view.visibility.previous === null ? null : context.settings.period.previous?.to })} />
          <LandscapeScreen view={view} />
        </>
      ) : (
        <RankEmptyState context={context} />
      )}
    </div>
  );
}
