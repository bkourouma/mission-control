import type { Metadata } from "next";
import { UnderConstruction } from "@/components/seo/shell/under-construction";

export const metadata: Metadata = { title: "Comparaison d'audits" };

export default function SeoAuditComparePage() {
  return <UnderConstruction description="La comparaison de deux audits : problèmes résolus, nouveaux problèmes et évolution du score de santé." />;
}
