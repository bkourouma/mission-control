import type { Metadata } from "next";
import { ExplorerScreen } from "@/components/seo/keywords-research/explorer-screen";
import { initialQueryFromParam } from "@/components/seo/keywords-research/explorer-logic";
import { loadSiteExampleQueries } from "@/lib/seo/keywords-research/site-example-queries";
import { loadKeywordsContext } from "./keywords-context";

export const metadata: Metadata = { title: "Explorer un mot-clé" };

export default async function SeoKeywordsExplorerPage({ params, searchParams }: PageProps<"/seo/[siteId]/mots-cles">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const context = await loadKeywordsContext(siteId);
  const exampleQueries = await loadSiteExampleQueries(siteId);
  return <ExplorerScreen context={{ ...context, exampleQueries }} initialQuery={initialQueryFromParam(search.mot)} />;
}
