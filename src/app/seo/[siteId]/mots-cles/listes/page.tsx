import type { Metadata } from "next";
import { ListsScreen } from "@/components/seo/keywords-research/lists-screen";
import { loadKeywordsContext } from "../keywords-context";

export const metadata: Metadata = { title: "Listes de mots-clés" };

export default async function SeoKeywordsListsPage({ params }: PageProps<"/seo/[siteId]/mots-cles/listes">) {
  const { siteId } = await params;
  const context = await loadKeywordsContext(siteId);
  return <ListsScreen context={context} />;
}
