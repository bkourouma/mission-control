import type { Metadata } from "next";
import { Settings } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Paramètres" };

export default function SeoParametresPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Paramètres" description="La configuration du projet." />
      <ComingSoon title="Les paramètres arrivent bientôt" description="Vous réglerez ici la portée suivie, le pays, la langue, les propriétés Search Console et GA4, les concurrents et l'archivage." icon={Settings} />
    </div>
  );
}
