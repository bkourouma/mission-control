import type { Metadata } from "next";
import { loadComparison } from "@/components/seo/audit/comparison/comparison-data";
import { ComparisonScreen } from "@/components/seo/audit/comparison/comparison-screen";

export const metadata: Metadata = { title: "Comparaison d'audits" };
// Les audits changent à chaque exploration : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoAuditComparePage({ params, searchParams }: PageProps<"/seo/[siteId]/audit/comparaison">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const load = await loadComparison(siteId, search);
  return <ComparisonScreen siteId={siteId} load={load} />;
}
