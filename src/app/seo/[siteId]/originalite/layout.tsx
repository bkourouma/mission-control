import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de l'écran Originalité (coquille statique : aucune donnée n'est lue ici). */
export default function SeoPageOriginalityLayout({ children }: LayoutProps<"/seo/[siteId]/originalite">) {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Originalité" description="Les pages publiées de votre site se ressemblent-elles trop entre elles ou avec vos textes de rédaction ?" />
      {children}
    </div>
  );
}
