import type { Metadata } from "next";
import { AuditRunPanel } from "@/components/seo/audit/run-panel";
import { RecalcWatcher } from "@/components/seo/audit/recalc-watcher";
import { loadOverview } from "@/components/seo/audit/overview/overview-data";
import { OverviewScreen } from "@/components/seo/audit/overview/overview-screen";

export const metadata: Metadata = { title: "Audit technique" };
// Les audits changent à chaque passage du robot et à la demande : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoAuditOverviewPage({ params }: PageProps<"/seo/[siteId]/audit">) {
  const { siteId } = await params;
  // Le chargeur capte toute erreur de lecture (aucun JSX dans un try) : le panneau d'audit reste affiché.
  const { panel, recalculating, body } = await loadOverview(siteId);

  return (
    <div className="min-w-0 space-y-6">
      <RecalcWatcher siteId={siteId} recalculating={recalculating} />
      <AuditRunPanel
        siteId={siteId}
        archived={panel.archived}
        activeRun={panel.activeRun}
        lastRun={panel.lastRun}
        scheduleText={panel.scheduleText}
        truncatedPages={panel.truncatedPages}
      />
      <OverviewScreen siteId={siteId} body={body} />
    </div>
  );
}
