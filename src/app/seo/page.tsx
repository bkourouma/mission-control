import type { Metadata } from "next";
import Link from "next/link";
import { FolderCog, Plus } from "lucide-react";
import { ProjectsBoard } from "@/components/seo/dashboard";
import { UmamiImportButton } from "@/components/seo/sites";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { loadProjectsDashboard } from "@/lib/seo/dashboard";
import type { ProjectsDashboard } from "@/lib/seo/dashboard-types";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Projets" };
// Les données changent à chaque collecte : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

function describe(d: ProjectsDashboard): string {
  const n = d.activeCount;
  if (n === 0 && d.archivedCount === 0) return "Tous vos sites suivis au même endroit.";
  return `${n} ${n > 1 ? "sites actifs" : "site actif"} : trafic organique, visibilité et positions d'un coup d'œil.`;
}

export default async function SeoProjetsPage() {
  // Les archivés sont chargés aussi : l'interrupteur de la page les affiche sans recharger.
  const dashboard = await loadProjectsDashboard({ includeArchived: true });

  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader
        title="Projets"
        description={describe(dashboard)}
        actions={
          <>
            <Link href="/seo/dossiers" className={cn(buttonVariants({ variant: "ghost" }), "h-8 pointer-coarse:h-10")}>
              <FolderCog aria-hidden />
              Gérer les dossiers
            </Link>
            <UmamiImportButton />
            <Link href="/seo/nouveau" className={cn(buttonVariants({ variant: "default" }), "h-8 pointer-coarse:h-10")}>
              <Plus aria-hidden />
              Nouveau site
            </Link>
          </>
        }
      />
      <ProjectsBoard dashboard={dashboard} />
    </div>
  );
}
