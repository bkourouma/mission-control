import type { Metadata } from "next";
import { FolderKanban } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";
import { SectionHeader } from "@/components/seo/ui/section-header";

export const metadata: Metadata = { title: "Projets" };

export default function SeoProjetsPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Projets" description="Tous vos sites suivis au même endroit." />
      <ComingSoon title="Les projets arrivent bientôt" description="Chaque site sera présenté sous forme de carte, avec sa santé, son trafic organique, sa visibilité et sa vitesse." icon={FolderKanban} />
    </div>
  );
}
