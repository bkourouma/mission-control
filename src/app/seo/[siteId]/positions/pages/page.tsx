import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UnderConstruction } from "@/components/seo/shell/under-construction";
import { prisma } from "@/lib/db";

// Squelette du lot 0 — rempli par le lot 2 ; fichiers du lot 2 : nouveaux fichiers sous src/components/seo/positions/pages/.
// Le lot 2 remplace le corps de cette page.

export const metadata: Metadata = { title: "Pages" };
// Les relevés changent chaque semaine : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoPositionsPagesPage({ params }: PageProps<"/seo/[siteId]/positions/pages">) {
  const { siteId } = await params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true } });
  if (!site) notFound();

  return (
    <UnderConstruction description="Vous y trouverez ici les mots-clés classés page par page, avec la page cible et la page réellement classée pour chacun." />
  );
}
