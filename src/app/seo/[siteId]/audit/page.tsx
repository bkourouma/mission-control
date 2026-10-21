import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Audit technique" };

export default function SeoAuditOverviewPage() {
  return <UnderConstruction description="Le score de santé du site, ses dix principaux problèmes à corriger et la courbe de son évolution d'un audit à l'autre." />;
}
