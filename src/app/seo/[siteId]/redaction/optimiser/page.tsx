import type { Metadata } from "next";
import { OptimizeScreen } from "@/components/seo/writing/optimize-screen";
import { loadWritingContext } from "../writing-context";

export const metadata: Metadata = { title: "Optimiser une page" };

export default async function SeoWritingOptimizePage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  const context = await loadWritingContext(siteId);
  return <OptimizeScreen context={context} />;
}
