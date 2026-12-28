import Link from "next/link";
import { CircleCheck, CirclePause } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { GeneralState, MergeState, SiteSummaryDto } from "../types";
import { siteInactiveLabel, siteMergeLabel, siteSettingsHref } from "./logic";

function SiteStatus({ site }: { site: SiteSummaryDto }) {
  const reason = siteInactiveLabel(site);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Badge variant={site.active ? "success" : "secondary"}>
        {site.active ? <CircleCheck aria-hidden /> : <CirclePause aria-hidden />}
        {site.active ? "Actif" : "Inactif"}
      </Badge>
      {reason && <span className="text-sm text-muted-foreground">{reason}</span>}
    </div>
  );
}

/** Liste des sites : tableau à partir de la taille tablette, cartes empilées sur téléphone. */
export function SitesList({ sites, mergeState, state = "ACTIVE" }: { sites: SiteSummaryDto[]; mergeState: MergeState; state?: GeneralState }) {
  if (sites.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucun site n&apos;est encore suivi.</p>;
  }
  return (
    <Table mobileCards>
      <caption className="sr-only">Sites suivis par l&apos;autopilote</caption>
      <TableHeader>
        <TableRow>
          <TableHead>Site</TableHead>
          <TableHead>Autopilote</TableHead>
          <TableHead>Fusions</TableHead>
          <TableHead>
            <span className="sr-only">Action</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sites.map((s) => (
          <TableRow key={s.siteId}>
            <TableCell>
              <div className="min-w-0">
                <p className="break-words font-medium">{s.name}</p>
                <p className="break-all text-sm text-muted-foreground">{s.domain}</p>
              </div>
            </TableCell>
            <TableCell label="Autopilote">
              <SiteStatus site={s} />
            </TableCell>
            <TableCell label="Fusions">{siteMergeLabel(s, mergeState, state)}</TableCell>
            <TableCell className="text-right">
              <Link href={siteSettingsHref(s.siteId)} className={cn(buttonVariants({ variant: "outline" }), "max-md:w-full")} aria-label={`Régler ce site : ${s.name}`}>
                Régler ce site
              </Link>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
