import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";

/** En-tête commun de l'écran Actions (coquille statique : aucune donnée n'est lue ici). */
export default function SeoActionsLayout({ children }: LayoutProps<"/seo/[siteId]/actions">) {
  return (
    <PageShell>
      <PageHeader title="Actions" description="Transformez les constats SEO en tâches suivies, avec échéance et responsable." />
      {children}
    </PageShell>
  );
}
