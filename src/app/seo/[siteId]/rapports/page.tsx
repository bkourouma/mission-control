import type { Metadata } from "next";
import { ReportsScreen } from "@/components/seo/reports/reports-screen";

export const metadata: Metadata = { title: "Rapports" };

export default async function SeoReportsPage({ params }: PageProps<"/seo/[siteId]/rapports">) {
  const { siteId } = await params;
  return <ReportsScreen context={{ siteId }} />;
}
