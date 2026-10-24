import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de l'écran Originalité (coquille statique : aucune donnée n'est lue ici). */
export default function SeoPageOriginalityLayout({ children }: LayoutProps<"/seo/[siteId]/originalite">) {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Originalité des pages publiées" description="Repérez les pages de votre site qui reprennent les mêmes textes, entre elles ou avec votre éditeur." />
      {children}
    </div>
  );
}
