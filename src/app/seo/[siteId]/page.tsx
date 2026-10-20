import type { Metadata } from "next";
import { LayoutDashboard } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Vue d'ensemble" };

export default function SeoVueEnsemblePage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Vue d'ensemble" description="L'essentiel de la performance du site dans Google." />
      <ComingSoon title="La vue d'ensemble arrive bientôt" description="Elle montrera les clics, les impressions, le CTR et la position moyenne, avec les meilleures pages et les meilleures requêtes." icon={LayoutDashboard} />
    </div>
  );
}
