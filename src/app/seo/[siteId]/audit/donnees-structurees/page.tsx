import type { Metadata } from "next";
import { StructuredScreen } from "@/components/seo/audit/structured/structured-screen";

export const metadata: Metadata = { title: "Données structurées" };

export default async function SeoAuditStructuredPage({ params }: PageProps<"/seo/[siteId]/audit/donnees-structurees">) {
  const { siteId } = await params;
  return <StructuredScreen siteId={siteId} />;
}
