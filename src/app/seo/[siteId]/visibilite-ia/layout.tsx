import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de l'écran Visibilité IA (coquille statique : aucune donnée n'est lue ici). */
export default function SeoAiVisibilityLayout({ children }: LayoutProps<"/seo/[siteId]/visibilite-ia">) {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Visibilité IA" description="Votre site est-il cité par les assistants IA à recherche web ? Suivez-le sur vos questions clés." />
      {children}
    </div>
  );
}
