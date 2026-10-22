import { WritingTabs } from "@/components/seo/shell/writing-tabs";
import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de la rédaction et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. */
export default async function SeoWritingLayout({ children, params }: LayoutProps<"/seo/[siteId]/redaction">) {
  const { siteId } = await params;
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Rédaction" description="Rédigez des textes optimisés pour Google avec l'aide de l'IA, en respectant l'identité et le ton de votre site." />
      <WritingTabs siteId={siteId} />
      {children}
    </div>
  );
}
