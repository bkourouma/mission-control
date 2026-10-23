import { SectionHeader } from "@/components/seo/ui/section-header";

/** En-tête commun de l'écran Alertes (coquille statique : aucune donnée n'est lue ici). */
export default function SeoAlertsLayout({ children }: LayoutProps<"/seo/[siteId]/alertes">) {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Alertes" description="Soyez prévenu quand vos positions, votre trafic ou votre site se dégradent." />
      {children}
    </div>
  );
}
