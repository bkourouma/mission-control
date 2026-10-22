import { KeywordsTabs } from "@/components/seo/shell/keywords-tabs";
import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de la recherche de mots-clés et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. */
export default async function SeoKeywordsLayout({ children, params }: LayoutProps<"/seo/[siteId]/mots-cles">) {
  const { siteId } = await params;
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Recherche de mots-clés" description="Découvrez ce que vos clients tapent dans Google : volumes, difficulté, idées de mots-clés et plan de contenu pour votre site." />
      <KeywordsTabs siteId={siteId} />
      {children}
    </div>
  );
}
