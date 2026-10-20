import type { Metadata } from "next";
import { Bot } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Agent SEO" };

export default function SeoAgentPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Agent SEO" description="Des analyses rédigées par Claude." />
      <ComingSoon title="L'agent SEO arrive bientôt" description="Claude analysera les données du site et proposera des actions concrètes et priorisées." icon={Bot} />
    </div>
  );
}
