import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Listes de mots-clés" };

export default function SeoKeywordsListsPage() {
  return <UnderConstruction description="Retrouvez vos listes de mots-clés enregistrées, organisées avec des étiquettes." />;
}
