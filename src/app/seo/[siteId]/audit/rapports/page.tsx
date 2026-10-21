import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Rapports thématiques" };

export default function SeoAuditReportsPage() {
  return <UnderConstruction description="Huit rapports thématiques pour lire l'audit par sujet, avec le détail de chaque famille de contrôles." />;
}
