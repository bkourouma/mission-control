import type { Metadata } from "next";
import { ReportScreen, reportTabFromParam } from "@/components/seo/reports/report-screen";

export const metadata: Metadata = { title: "Rapport" };

export default async function SeoReportPage({ params, searchParams }: PageProps<"/seo/[siteId]/rapports/[reportId]">) {
  const [{ siteId, reportId }, search] = await Promise.all([params, searchParams]);
  return <ReportScreen context={{ siteId }} reportId={reportId} initialTab={reportTabFromParam(search.onglet)} />;
}
