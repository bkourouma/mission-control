import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Fiche du site" };

export default function SeoWritingSiteProfilePage() {
  return <UnderConstruction description="La fiche de votre site : activité, public visé, ton, mots à éviter et consignes que l'IA respectera dans chaque texte." />;
}
