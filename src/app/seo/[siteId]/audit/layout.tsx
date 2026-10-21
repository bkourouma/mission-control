import { AuditTabs } from "@/components/seo/shell/audit-tabs";
import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun d'Audit et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. L'existence du site est vérifiée par le layout [siteId]. */
export default async function SeoAuditLayout({ children, params }: LayoutProps<"/seo/[siteId]/audit">) {
  const { siteId } = await params;
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Audit technique" description="La santé technique de votre site : problèmes détectés, pages explorées, évolution entre deux audits et vitesse de chargement." />
      <AuditTabs siteId={siteId} />
      {children}
    </div>
  );
}
