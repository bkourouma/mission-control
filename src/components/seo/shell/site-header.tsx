import { ExternalLink } from "lucide-react";
import { SiteSwitcher, type SwitcherSite } from "./site-switcher";

/** En-tête commun aux pages d'un site : identité du site et sélecteur. */
export function SiteHeader({ site, sites }: { site: SwitcherSite; sites: SwitcherSite[] }) {
  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between md:px-6">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-semibold">{site.name}</p>
          {site.archived && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Archivé</span>
          )}
        </div>
        <a
          href={`https://${site.domain}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-8 max-w-full pointer-coarse:min-h-10 items-center gap-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="truncate">{site.domain}</span>
          <ExternalLink className="size-3 shrink-0" aria-hidden />
          <span className="sr-only">(ouvre le site dans un nouvel onglet)</span>
        </a>
      </div>
      <SiteSwitcher sites={sites} currentId={site.id} />
    </div>
  );
}
