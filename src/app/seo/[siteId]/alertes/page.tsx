import type { Metadata } from "next";
import { AlertsScreen } from "@/components/seo/alerts/alerts-screen";
import { alertsTabFromParam } from "@/components/seo/alerts/alerts-tabs";

export const metadata: Metadata = { title: "Alertes" };

export default async function SeoAlertsPage({ params, searchParams }: PageProps<"/seo/[siteId]/alertes">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  return <AlertsScreen context={{ siteId }} initialTab={alertsTabFromParam(search.onglet)} />;
}
