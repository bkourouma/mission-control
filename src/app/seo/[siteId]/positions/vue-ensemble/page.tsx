import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Link2Off } from "lucide-react";
import { KeywordsSection } from "@/components/seo/positions/keywords-section";
import { Notice } from "@/components/seo/positions/notice";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { prisma } from "@/lib/db";
import { getKeywords } from "@/lib/seo-keywords";
import type { KeywordsDto } from "@/lib/serp";
import { sharedSerper } from "@/lib/serper";
import { cn } from "@/lib/utils";

// TEMPORAIRE (lot 0) : cet écran est l'ancien écran Positions (relevés Serper), déplacé à l'identique dans « Vue d'ensemble »
// pour rester utilisable. Le lot 2 le remplace par la vue d'ensemble DataForSEO ; fichiers du lot 2 : cette page et
// src/components/seo/positions/** (nouveaux fichiers sous src/components/seo/positions/overview/).
// L'en-tête « Positions » et la barre de sous-onglets viennent de positions/layout.tsx.

export const metadata: Metadata = { title: "Positions — Vue d'ensemble" };
// Les relevés changent chaque semaine et les décisions à chaque clic : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoPositionsPage({ params }: PageProps<"/seo/[siteId]/positions/vue-ensemble">) {
  const { siteId } = await params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, umamiWebsiteId: true, archivedAt: true } });
  if (!site) notFound();

  const header = <SectionHeader as="h2" title="Vue d'ensemble" description={`Où ${site.domain} apparaît dans Google sur ses mots-clés objectifs, et qui occupe la 1re page à sa place.`} />;
  const note = <p className="text-xs text-muted-foreground">Les positions sont relevées chaque semaine via Serper. Le relevé passera à DataForSEO dans un prochain chantier.</p>;

  if (!site.umamiWebsiteId) {
    return (
      <div className="min-w-0 space-y-6">
        {header}
        {note}
        <Notice icon={Link2Off} title="Reliez ce site à Umami pour suivre ses positions">
          <p>Les mots-clés objectifs et leurs relevés sont rattachés au site Umami. Choisissez le site Umami correspondant dans les paramètres : les positions apparaîtront ici.</p>
          <Link href={`/seo/${site.id}/parametres`} className={cn(buttonVariants({ variant: "default", size: "default" }))}>
            Ouvrir les paramètres
          </Link>
        </Notice>
      </div>
    );
  }

  // Premier affichage lu en base, sans Umami ni appel réseau ; si la lecture échoue, le composant client réessaie par l'API.
  let initial: KeywordsDto | null = null;
  try {
    initial = await getKeywords(site.umamiWebsiteId, site.domain, !!sharedSerper());
  } catch (err) {
    console.error("[positions]", (err as Error).message);
  }

  return (
    <div className="min-w-0 space-y-6">
      {header}
      {note}
      <KeywordsSection umamiId={site.umamiWebsiteId} initialData={initial} archived={site.archivedAt !== null} />
    </div>
  );
}
