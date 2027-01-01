import { SectionHeader } from "@/components/seo/ui/section-header";
import { PageShell } from "@/components/ui/page-shell";

/** En-tête commun de l'écran Backlinks (coquille statique : aucune donnée n'est lue ici). */
export default function SeoBacklinksLayout({ children }: LayoutProps<"/seo/[siteId]/backlinks">) {
  return (
    <PageShell size="wide">
      <SectionHeader title="Backlinks" description="Qui parle de votre site : les autres sites qui font un lien vers le vôtre. Plus il y en a de qualité, mieux Google vous classe." />
      {children}
    </PageShell>
  );
}
