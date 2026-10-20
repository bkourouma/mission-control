import type { Metadata } from "next";
import { Search } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Search Console" };

export default function SeoSearchConsolePage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Search Console" description="Les données de Google Search Console pour ce site." />
      <ComingSoon title="Search Console arrive bientôt" description="Vous y retrouverez les requêtes, les pages, les pays et les appareils qui amènent des visiteurs depuis Google." icon={Search} />
    </div>
  );
}
