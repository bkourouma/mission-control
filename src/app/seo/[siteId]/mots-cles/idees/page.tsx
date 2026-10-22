import type { Metadata } from "next";
import { IdeasScreen } from "@/components/seo/keywords-research/ideas-screen";
import { modeFromParam, seedFromParam } from "@/components/seo/keywords-research/ideas-screen-logic";
import { loadKeywordsContext } from "../keywords-context";

export const metadata: Metadata = { title: "Idées de mots-clés" };

export default async function SeoKeywordsIdeasPage({ params, searchParams }: PageProps<"/seo/[siteId]/mots-cles/idees">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const context = await loadKeywordsContext(siteId);
  return <IdeasScreen context={context} initialSeed={seedFromParam(search.mot)} initialMode={modeFromParam(search.mode)} />;
}
