import { KeywordsTabs } from "@/components/seo/shell/keywords-tabs";
import { PageShell } from "@/components/ui/page-shell";
import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de la recherche de mots-clés et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. */
export default async function SeoKeywordsLayout({ children, params }: LayoutProps<"/seo/[siteId]/mots-cles">) {
  const { siteId } = await params;
  return (
    <PageShell size="wide">
      <SectionHeader title="Recherche de mots-clés" description="Trouvez ce que vos clients tapent dans Google, puis décidez quelles pages écrire." />
      <KeywordsTabs siteId={siteId} />
      {children}
    </PageShell>
  );
}
