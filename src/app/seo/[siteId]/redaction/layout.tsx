import { PageShell } from "@/components/ui/page-shell";
import { WritingHeader } from "./writing-header";

/** En-tête commun de la rédaction et barre de sous-onglets ; chaque sous-onglet est une route (une page.tsx) remplie séparément. */
export default async function SeoWritingLayout({ children, params }: LayoutProps<"/seo/[siteId]/redaction">) {
  const { siteId } = await params;
  return (
    <PageShell size="wide">
      <WritingHeader siteId={siteId} />
      {children}
    </PageShell>
  );
}
