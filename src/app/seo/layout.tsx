import type { ReactNode } from "react";
import { SeoNav } from "@/components/seo/shell/seo-nav";

/** Coquille du module SEO : colonne latérale (≥ md) ou onglets défilants (téléphone), contenu à droite. */
export default function SeoLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-52 shrink-0 overflow-y-auto border-r border-sidebar-border bg-sidebar md:block">
        <SeoNav variant="side" />
      </aside>
      <div className="min-w-0 flex-1">
        <SeoNav variant="tabs" />
        {children}
      </div>
    </div>
  );
}
