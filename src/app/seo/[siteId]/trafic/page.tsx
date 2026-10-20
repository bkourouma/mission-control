import type { Metadata } from "next";
import { TrendingUp } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Trafic organique" };

export default function SeoTraficPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Trafic organique" description="Les visites venues des moteurs de recherche." />
      <ComingSoon title="Le trafic organique arrive bientôt" description="Cette page croisera Search Console et GA4 pour chaque page : ce que Google affiche, et ce que les visiteurs font ensuite." icon={TrendingUp} />
    </div>
  );
}
