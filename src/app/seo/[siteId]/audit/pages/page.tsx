import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Explorateur de pages" };

export default function SeoAuditPagesPage() {
  return <UnderConstruction description="La liste des pages explorées, avec des filtres combinables en ET / OU et les colonnes de votre choix." />;
}
