import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de l'écran Rapports (coquille statique : aucune donnée n'est lue ici). */
export default function SeoReportsLayout({ children }: LayoutProps<"/seo/[siteId]/rapports">) {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Rapports" description="Composez des rapports PDF, planifiez leur envoi et gardez-en l'historique." />
      {children}
    </div>
  );
}
