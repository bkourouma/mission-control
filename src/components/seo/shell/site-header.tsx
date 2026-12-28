import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SiteCrumbs } from "./site-crumbs";
import { SiteSwitcher, type SwitcherSite } from "./site-switcher";

/**
 * En-tête commun aux pages d'un site : position, identité du site et sélecteur.
 * Sur téléphone, une seule rangée (sélecteur et bouton vers le site) : la barre du menu indique déjà la section.
 */
export function SiteHeader({ site, sites }: { site: SwitcherSite; sites: SwitcherSite[] }) {
  const href = `https://${site.domain}`;
  const archived = site.archived && <Badge variant="secondary">Archivé</Badge>;
  return (
    <div className="border-b border-border px-4 py-2 md:px-6 md:py-3">
      <SiteCrumbs siteId={site.id} siteName={site.name} className="mb-1.5 hidden md:block" />
      <div className="flex items-center gap-2 md:justify-between md:gap-4">
        <div className="hidden min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 md:flex">
          <p className="max-w-full truncate type-section-title">{site.name}</p>
          {archived}
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 max-w-full min-w-0 items-center gap-1 rounded-sm text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            <span className="truncate">{site.domain}</span>
            <ExternalLink className="size-3 shrink-0" aria-hidden />
            <span className="sr-only">(ouvre le site dans un nouvel onglet)</span>
          </a>
        </div>
        <div className="min-w-0 flex-1 md:w-64 md:flex-none">
          <SiteSwitcher sites={sites} currentId={site.id} />
        </div>
        <div className="flex shrink-0 items-center gap-2 md:hidden">
          {archived}
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Ouvrir ${site.domain} dans un nouvel onglet`}
            className={cn(buttonVariants({ variant: "outline", size: "icon" }), "pointer-coarse:size-11")}
          >
            <ExternalLink aria-hidden />
          </a>
        </div>
      </div>
    </div>
  );
}
