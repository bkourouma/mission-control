import { PositionsTabs } from "@/components/seo/shell/positions-tabs";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { PageShell } from "@/components/ui/page-shell";

/** En-tête commun de Positions et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. */
export default async function SeoPositionsLayout({ children, params }: LayoutProps<"/seo/[siteId]/positions">) {
  const { siteId } = await params;
  return (
    <PageShell size="wide">
      <SectionHeader title="Positions" description="À quelle place votre site apparaît dans Google sur vos mots-clés, et qui est devant vous." />
      <PositionsTabs siteId={siteId} />
      {children}
    </PageShell>
  );
}
