import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Nouveau site" };

export default function SeoNouveauPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Nouveau site" description="Ajoutez un site à suivre." />
      <ComingSoon title="La création de projet arrive bientôt" description="Vous pourrez créer un projet à la main ou importer un site déjà suivi dans Umami." icon={Plus} />
    </div>
  );
}
