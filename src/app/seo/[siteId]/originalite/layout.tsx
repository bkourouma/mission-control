import { SectionHeader } from "@/components/seo/ui/section-header";
import { PageShell } from "@/components/ui/page-shell";

/** En-tête commun de l'écran Originalité (coquille statique : aucune donnée n'est lue ici). */
export default function SeoPageOriginalityLayout({ children }: LayoutProps<"/seo/[siteId]/originalite">) {
  return (
    <PageShell size="wide">
      <SectionHeader title="Originalité des pages publiées" description="Vérifiez que vos pages ne répètent pas les mêmes textes : Google met moins en avant les pages qui se ressemblent." />
      {children}
    </PageShell>
  );
}
