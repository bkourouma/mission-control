import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { GeneralState, MergeState, SiteSummaryDto } from "../types";
import { siteInactiveLabel, siteMergeLabel, siteSettingsHref } from "./logic";

function SiteStatus({ site }: { site: SiteSummaryDto }) {
  const reason = siteInactiveLabel(site);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Badge variant={site.active ? "secondary" : "outline"}>{site.active ? "Actif" : "Inactif"}</Badge>
      {reason && <span className="text-sm text-muted-foreground">{reason}</span>}
    </div>
  );
}

function SiteLink({ site }: { site: SiteSummaryDto }) {
  return (
    <Link
      href={siteSettingsHref(site.siteId)}
      className={cn(buttonVariants({ variant: "outline" }), "h-10 w-full md:h-8 md:w-auto")}
      aria-label={`Régler ce site : ${site.name}`}
    >
      Régler ce site
    </Link>
  );
}

/** Liste des sites : cartes empilées sur téléphone, tableau à partir de la taille tablette. */
export function SitesList({ sites, mergeState, state = "ACTIVE" }: { sites: SiteSummaryDto[]; mergeState: MergeState; state?: GeneralState }) {
  if (sites.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucun site n&apos;est encore suivi.</p>;
  }
  return (
    <>
      <ul className="space-y-3 md:hidden">
        {sites.map((s) => (
          <li key={s.siteId} className="space-y-2 rounded-lg border p-3">
            <div className="min-w-0">
              <p className="break-words font-medium">{s.name}</p>
              <p className="break-all text-sm text-muted-foreground">{s.domain}</p>
            </div>
            <SiteStatus site={s} />
            <p className="text-sm">{siteMergeLabel(s, mergeState, state)}</p>
            <SiteLink site={s} />
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Sites suivis par l&apos;autopilote</caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-2 pr-3 font-medium">
                Site
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Autopilote
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Fusions
              </th>
              <th scope="col" className="py-2 font-medium">
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sites.map((s) => (
              <tr key={s.siteId} className="border-b last:border-0">
                <td className="py-2 pr-3">
                  <p className="font-medium">{s.name}</p>
                  <p className="text-muted-foreground">{s.domain}</p>
                </td>
                <td className="py-2 pr-3">
                  <SiteStatus site={s} />
                </td>
                <td className="py-2 pr-3">{siteMergeLabel(s, mergeState, state)}</td>
                <td className="py-2 text-right">
                  <SiteLink site={s} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
