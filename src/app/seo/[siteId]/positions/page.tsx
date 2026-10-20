import type { Metadata } from "next";
import { LineChart } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Positions" };

export default function SeoPositionsPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Positions" description="Où le site apparaît dans Google." />
      <ComingSoon title="Les positions arrivent bientôt" description="Vous suivrez ici les positions du site sur Google, et celles de vos concurrents, mot-clé par mot-clé." icon={LineChart} />
    </div>
  );
}
