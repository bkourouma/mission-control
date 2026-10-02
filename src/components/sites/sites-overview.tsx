"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { ActiveNow, Delta, RangeTabs, SetupPanel, StatTile } from "@/components/sites/parts";
import { Skeleton } from "@/components/ui/skeleton";
import { RANGE_PHRASE, formatCount, type OverviewItem, type Range } from "@/lib/analytics";
import { useOverview } from "@/lib/analytics-hooks";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

export function SitesOverview({ range }: { range: Range }) {
  // `isPending` (pas `isLoading`) : tant qu'il n'y a ni données ni erreur — y compris requête en pause, onglet masqué ou hors ligne — on montre le squelette, jamais une page vide.
  const { data, error, isPending: isLoading, isFetching, isPlaceholderData } = useOverview(range);
  const overview = data?.configured ? data : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Visites des sites</h1>
          <p className="text-sm text-muted-foreground">
            Combien de personnes visitent tes sites marketing — sur {RANGE_PHRASE[range]}
            {overview && <span> · mis à jour {ago(overview.fetchedAt)}</span>}.
          </p>
        </div>
        <RangeTabs basePath="/sites" range={range} />
      </header>

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : error ? (
        <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {error.message}
        </p>
      ) : data && !data.configured ? (
        <SetupPanel reason="not-configured" />
      ) : overview && overview.sites.length === 0 ? (
        <SetupPanel reason="no-sites" />
      ) : (
        overview && (
          <div className={cn("space-y-6 transition-opacity", isFetching && isPlaceholderData && "opacity-60")}>
            <Totals sites={overview.sites} />
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {overview.sites.map((site) => (
                <SiteCard key={site.id} site={site} range={range} />
              ))}
            </ul>
          </div>
        )
      )}
    </div>
  );
}

function Totals({ sites }: { sites: OverviewItem[] }) {
  const sum = (pick: (s: OverviewItem) => number) => sites.reduce((n, s) => n + pick(s), 0);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <StatTile label="Visiteurs (tous les sites)" value={formatCount(sum((s) => s.totals.visitors))}>
        <Delta current={sum((s) => s.totals.visitors)} previous={sum((s) => s.previous.visitors)} />
      </StatTile>
      <StatTile label="Pages vues (tous les sites)" value={formatCount(sum((s) => s.totals.pageviews))}>
        <Delta current={sum((s) => s.totals.pageviews)} previous={sum((s) => s.previous.pageviews)} />
      </StatTile>
      <StatTile className="col-span-2 sm:col-span-1" label="En ce moment" value={formatCount(sum((s) => s.active))} hint={sum((s) => s.active) === 1 ? "visiteur connecté" : "visiteurs connectés"} />
    </div>
  );
}

function SiteCard({ site, range }: { site: OverviewItem; range: Range }) {
  return (
    <li>
      <Link
        href={`/sites/${site.id}?range=${range}`}
        className="group block rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{site.name}</h2>
            {site.domain && <p className="truncate text-xs text-muted-foreground">{site.domain}</p>}
          </div>
          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
        </div>
        <div className="mt-4 flex items-end justify-between gap-3">
          <div>
            <p className="text-3xl font-semibold tracking-tight">{formatCount(site.totals.visitors)}</p>
            <p className="text-xs text-muted-foreground">visiteurs</p>
          </div>
          <div className="text-right">
            <Delta current={site.totals.visitors} previous={site.previous.visitors} />
            <p className="mt-1 text-xs text-muted-foreground">
              <span className="tabular-nums">{formatCount(site.totals.pageviews)}</span> pages vues
            </p>
          </div>
        </div>
        <div className="mt-3 border-t border-border pt-2">
          <ActiveNow count={site.active} />
        </div>
      </Link>
    </li>
  );
}
