import { PageShell } from "@/components/ui/page-shell";

/** Conteneur de l'écran Visibilité IA (l'en-tête, avec son action d'export, est rendu par l'écran). */
export default function SeoAiVisibilityLayout({ children }: LayoutProps<"/seo/[siteId]/visibilite-ia">) {
  return <PageShell size="wide">{children}</PageShell>;
}
