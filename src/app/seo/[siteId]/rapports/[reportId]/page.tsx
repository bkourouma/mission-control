import type { Metadata } from "next";
import { FileText } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";

export const metadata: Metadata = { title: "Rapport" };

/** Coquille statique : aucune lecture de base tant que l'écran n'est pas construit. */
export default async function SeoReportPage({ params }: PageProps<"/seo/[siteId]/rapports/[reportId]">) {
  await params;
  return <ComingSoon title="Rapport en préparation" description="Vous pourrez ici consulter le contenu de ce rapport et le télécharger au format PDF." icon={FileText} />;
}
