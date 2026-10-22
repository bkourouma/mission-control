import type { Metadata } from "next";
import { RecalcWatcher } from "@/components/seo/audit/recalc-watcher";
import { loadComparison } from "@/components/seo/audit/comparison/comparison-data";
import { ComparisonScreen } from "@/components/seo/audit/comparison/comparison-screen";
import { readRecalculating } from "@/lib/seo/audit/recalc-state";

export const metadata: Metadata = { title: "Comparaison d'audits" };
// Les audits changent à chaque exploration : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/** Audit affiché (« vers ») quand la comparaison est prête ; sinon le dernier audit lisible. */
const shownAuditId = (load: Awaited<ReturnType<typeof loadComparison>>): string | undefined =>
  load.kind === "loaded" && load.body.kind === "ready" ? load.body.data.to.id : undefined;

/** Les compteurs viennent des problèmes : un échec de cette lecture légère ne doit jamais empêcher d'afficher la page. */
async function readBanner(siteId: string, auditId: string | undefined): Promise<boolean> {
  try {
    return await readRecalculating(siteId, auditId);
  } catch {
    return false;
  }
}

export default async function SeoAuditComparePage({ params, searchParams }: PageProps<"/seo/[siteId]/audit/comparaison">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const load = await loadComparison(siteId, search);
  const auditId = shownAuditId(load);
  const recalculating = load.kind === "loaded" ? await readBanner(siteId, auditId) : false;
  return (
    <div className="min-w-0 space-y-6">
      <RecalcWatcher siteId={siteId} auditId={auditId} recalculating={recalculating} />
      <ComparisonScreen siteId={siteId} load={load} />
    </div>
  );
}
