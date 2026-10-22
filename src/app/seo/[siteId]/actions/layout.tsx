import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de l'écran Actions (coquille statique : aucune donnée n'est lue ici). */
export default function SeoActionsLayout({ children }: LayoutProps<"/seo/[siteId]/actions">) {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Actions" description="Transformez les constats SEO en tâches suivies, avec échéance et responsable." />
      {children}
    </div>
  );
}
