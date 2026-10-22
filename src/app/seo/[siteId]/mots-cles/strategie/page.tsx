import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Stratégie de contenu" };

export default function SeoKeywordsStrategyPage() {
  return <UnderConstruction description="Partez de 5 mots-clés au plus : ils seront regroupés en sujets, avec des pages piliers et des sous-pages pour structurer votre contenu." />;
}
