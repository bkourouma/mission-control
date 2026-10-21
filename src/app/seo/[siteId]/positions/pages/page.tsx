import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PagesScreen } from "@/components/seo/positions/pages/pages-screen";
import { RankSettingsBar } from "@/components/seo/rank/settings-bar";
import { RankBanners, RankEmptyState } from "@/components/seo/rank/state";
import { loadPagesView, loadRankContext } from "@/lib/seo/rank-queries";

export const metadata: Metadata = { title: "Pages" };
// Les relevés changent chaque semaine : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoPositionsPagesPage({ params, searchParams }: PageProps<"/seo/[siteId]/positions/pages">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const context = await loadRankContext(siteId, search);
  if (!context) notFound();

  return (
    <div className="min-w-0 space-y-6">
      <RankBanners context={context} />
      <RankSettingsBar context={context} />
      {context.empty ? <RankEmptyState context={context} /> : <PagesScreen view={await loadPagesView(context)} />}
    </div>
  );
}
