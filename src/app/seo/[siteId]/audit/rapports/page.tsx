import type { Metadata } from "next";
import { RecalcWatcher } from "@/components/seo/audit/recalc-watcher";
import { loadReportsData } from "@/components/seo/audit/reports/reports-data";
import { parseReportParam } from "@/components/seo/audit/reports/reports-logic";
import { ReportsScreen } from "@/components/seo/audit/reports/reports-screen";
import { SectionHeader } from "@/components/seo/ui";

export const metadata: Metadata = { title: "Rapports thématiques" };
// Les audits changent chaque nuit et à la demande : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoAuditReportsPage({ params, searchParams }: PageProps<"/seo/[siteId]/audit/rapports">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const report = parseReportParam(search);
  const data = await loadReportsData(siteId, report);

  return (
    <div className="min-w-0 space-y-6">
      <RecalcWatcher siteId={siteId} recalculating={data.status === "ready" && data.recalculating} />
      <SectionHeader
        as="h2"
        title="Rapports thématiques"
        description="L'audit rangé par sujet. Choisissez un sujet pour voir ce qui ne va pas et comment le corriger."
      />
      <ReportsScreen siteId={siteId} data={data} report={report} />
    </div>
  );
}
