import type { Metadata } from "next";
import { StrategyScreen } from "@/components/seo/keywords-research/strategy-screen";
import { loadKeywordsContext } from "../keywords-context";

export const metadata: Metadata = { title: "Stratégie de contenu" };

export default async function SeoKeywordsStrategyPage({ params }: PageProps<"/seo/[siteId]/mots-cles/strategie">) {
  const { siteId } = await params;
  const context = await loadKeywordsContext(siteId);
  return <StrategyScreen context={context} />;
}
