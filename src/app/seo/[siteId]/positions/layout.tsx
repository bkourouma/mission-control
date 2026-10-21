import { PositionsTabs } from "@/components/seo/shell/positions-tabs";
import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de Positions et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. */
export default async function SeoPositionsLayout({ children, params }: LayoutProps<"/seo/[siteId]/positions">) {
  const { siteId } = await params;
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Positions" description="Où votre site apparaît dans Google sur ses mots-clés objectifs, et qui occupe la première page à sa place." />
      <PositionsTabs siteId={siteId} />
      {children}
    </div>
  );
}
