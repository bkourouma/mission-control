import type { Metadata } from "next";
import { ScanSearch } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";

export const metadata: Metadata = { title: "Originalité" };

/** SQUELETTE (phase 3, lot 0) : le lot 4 le remplace par l'écran d'analyse des pages publiées. */
export default async function SeoPageOriginalityPage({ params }: PageProps<"/seo/[siteId]/originalite">) {
  await params;
  return <ComingSoon title="Analyse à venir" description="L'analyse de l'originalité de vos pages publiées sera bientôt disponible ici." icon={ScanSearch} />;
}
