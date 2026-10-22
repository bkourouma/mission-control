import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Idées de mots-clés" };

export default function SeoKeywordsIdeasPage() {
  return <UnderConstruction description="Six modes pour trouver des idées de mots-clés, présentées en groupes avec des filtres, et exportables en CSV ou XLSX." />;
}
