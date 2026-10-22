import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Explorer un mot-clé" };

export default function SeoKeywordsExplorerPage() {
  return <UnderConstruction description="Saisissez un mot-clé pour obtenir sa fiche (volume de recherche, difficulté, tendance) et un aperçu des dix premiers résultats de Google." />;
}
