import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Plus } from "lucide-react";
import { ProjectsBoard } from "@/components/seo/dashboard";
import { ProjectsMenu } from "@/components/seo/sites/projects-menu";
import { SupervisorBanner } from "@/components/seo/superviseur/supervisor-banner";
import { UmamiImportButton } from "@/components/seo/sites";
import { SpendSummarySection } from "@/components/seo/spend/spend-summary-section";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { loadProjectsDashboard } from "@/lib/seo/dashboard";
import { countByStatus } from "@/lib/seo/superviseur/store";
import type { RecommendationStatus } from "@/lib/seo/superviseur/types";
import type { ProjectsDashboard } from "@/lib/seo/dashboard-types";

export const metadata: Metadata = { title: "Projets" };
// Les données changent à chaque collecte : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

function describe(d: ProjectsDashboard): string {
  const n = d.activeCount;
  if (n === 0 && d.archivedCount === 0) return "Tous vos sites suivis au même endroit.";
  return `${n} ${n > 1 ? "sites actifs" : "site actif"} : trafic organique, visibilité et positions d'un coup d'œil.`;
}

export default async function SeoProjetsPage() {
  // Les archivés sont chargés aussi : l'interrupteur de la page les affiche sans recharger. La période « Trafic » de chaque carte
  // finit au dernier jour livré par Google (retard normal) : 28 jours complets et leur variation, au lieu d'une période « partielle ».
  const dashboard = await loadProjectsDashboard({ includeArchived: true, alignTrafficToDataEnd: true });
  // Compteurs du superviseur pour le bandeau : une lecture en échec n'empêche jamais la page de s'afficher.
  const supervisorCounts: Record<RecommendationStatus, number> | null = await countByStatus().catch((error) => {
    console.error("[seo] bandeau du superviseur : compteurs illisibles", error);
    return null;
  });
  const hasSites = dashboard.activeCount + dashboard.archivedCount > 0;

  return (
    <PageShell size="wide">
      <SectionHeader
        title="Projets"
        description={describe(dashboard)}
        actions={
          hasSites ? (
            <>
              <ProjectsMenu />
              <UmamiImportButton />
              <Link href="/seo/nouveau" className={buttonVariants({ variant: "default" })}>
                <Plus aria-hidden />
                Nouveau site
              </Link>
            </>
          ) : (
            // Aucun site : l'accueil ci-dessous propose déjà l'import et la création.
            <ProjectsMenu />
          )
        }
      />
      <SupervisorBanner counts={supervisorCounts} />
      {/* Résumé de la dépense DataForSEO : chargé à part, une erreur de lecture n'affecte pas la page. */}
      <Suspense fallback={<Skeleton className="h-[4.25rem] rounded-xl" />}>
        <SpendSummarySection />
      </Suspense>
      <ProjectsBoard dashboard={dashboard} />
    </PageShell>
  );
}
