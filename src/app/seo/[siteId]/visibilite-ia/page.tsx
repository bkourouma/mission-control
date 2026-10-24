import type { Metadata } from "next";
import { AiVisibilityScreen } from "@/components/seo/ai-visibility/ai-visibility-screen";

export const metadata: Metadata = { title: "Visibilité IA" };

export default async function SeoAiVisibilityPage({ params }: PageProps<"/seo/[siteId]/visibilite-ia">) {
  const { siteId } = await params;
  return <AiVisibilityScreen siteId={siteId} />;
}
