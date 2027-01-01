import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";

/** En-tête commun de l'écran Rapports (coquille statique : aucune donnée n'est lue ici). */
export default function SeoReportsLayout({ children }: LayoutProps<"/seo/[siteId]/rapports">) {
  return (
    <PageShell>
      <PageHeader title="Rapports" description="Composez des rapports PDF, planifiez leur envoi et gardez-en l'historique." />
      {children}
    </PageShell>
  );
}
