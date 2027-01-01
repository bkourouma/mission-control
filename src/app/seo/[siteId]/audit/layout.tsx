import { AuditTabs } from "@/components/seo/shell/audit-tabs";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { PageShell } from "@/components/ui/page-shell";

/** En-tête commun d'Audit et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. L'existence du site est vérifiée par le layout [siteId]. */
export default async function SeoAuditLayout({ children, params }: LayoutProps<"/seo/[siteId]/audit">) {
  const { siteId } = await params;
  return (
    <PageShell size="wide">
      <SectionHeader title="Audit technique" description="Votre site est-il en bon état ? Voyez les problèmes à corriger, du plus important au moins important." />
      <AuditTabs siteId={siteId} />
      {children}
    </PageShell>
  );
}
