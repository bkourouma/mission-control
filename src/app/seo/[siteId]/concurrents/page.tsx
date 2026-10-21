import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UnderConstruction } from "@/components/seo/shell/under-construction";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { prisma } from "@/lib/db";

// Squelette du lot 0 — rempli par le lot 3 ; fichiers du lot 3 : nouveaux fichiers sous src/components/seo/competitors/ et sous-routes de src/app/seo/[siteId]/concurrents/.
// Le lot 3 remplace le corps de cette page.

export const metadata: Metadata = { title: "Concurrents" };
// Les relevés changent chaque semaine : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoCompetitorsPage({ params }: PageProps<"/seo/[siteId]/concurrents">) {
  const { siteId } = await params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true } });
  if (!site) notFound();

  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Concurrents" description={`Comparez ${site.domain} aux sites qui occupent les mêmes résultats Google.`} />
      <UnderConstruction description="Vous y trouverez la comparaison des concurrents suivis, leur découverte, la vue détaillée d’un domaine, les variations et l’écart de mots-clés." />
    </div>
  );
}
