import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Documents de rédaction" };

export default function SeoWritingDocumentsPage() {
  return <UnderConstruction description="La liste des textes que vous avez enregistrés, à rouvrir, modifier ou poursuivre." />;
}
