import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";

/** En-tête commun de l'écran Alertes (coquille statique : aucune donnée n'est lue ici). */
export default function SeoAlertsLayout({ children }: LayoutProps<"/seo/[siteId]/alertes">) {
  return (
    <PageShell>
      <PageHeader title="Alertes" description="Soyez prévenu quand vos positions, votre trafic ou votre site se dégradent." />
      {children}
    </PageShell>
  );
}
