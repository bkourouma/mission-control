import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de l'écran Backlinks (coquille statique : aucune donnée n'est lue ici). */
export default function SeoBacklinksLayout({ children }: LayoutProps<"/seo/[siteId]/backlinks">) {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Backlinks" description="Les sites qui font un lien vers le vôtre, l'autorité estimée de votre domaine et son évolution." />
      {children}
    </div>
  );
}
