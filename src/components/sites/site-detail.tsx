"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { ActiveNow, BarList, Delta, RangeTabs, SetupPanel, StatTile } from "@/components/sites/parts";
import { KeywordsSection } from "@/components/sites/keywords-section";
import { SearchSection } from "@/components/sites/search-section";
import { SeoAgentSection } from "@/components/sites/seo-agent-section";
import { TrafficChart } from "@/components/sites/traffic-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { RANGE_LABEL, avgDuration, bounceRate, browserLabel, countryLabel, deviceLabel, formatCount, formatDuration, type DetailDto, type Range } from "@/lib/analytics";
import { useSiteDetail } from "@/lib/analytics-hooks";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

export function SiteDetail({ id, range }: { id: string; range: Range }) {
  // `isPending` (pas `isLoading`) : jamais de page vide quand la requête est en pause (onglet masqué, hors ligne).
  const { data, error, isPending: isLoading, isFetching, isPlaceholderData } = useSiteDetail(id, range);
  const detail = data?.configured ? data : null;
  const notFound = error instanceof ApiError && error.status === 404;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
      <Link href={`/sites?range=${range}`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Tous les sites
      </Link>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-64" />
          <div className="grid gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : notFound ? (
        <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          Ce site n&apos;existe pas (ou plus) dans Umami.
        </p>
      ) : error ? (
        <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {error.message}
        </p>
      ) : data && !data.configured ? (
        <SetupPanel reason="not-configured" />
      ) : (
        detail && <Body detail={detail} range={range} id={id} dimmed={isFetching && isPlaceholderData} />
      )}
    </div>
  );
}

function Body({ detail, range, id, dimmed }: { detail: DetailDto; range: Range; id: string; dimmed: boolean }) {
  const { totals, previous, site } = detail;
  const bounce = bounceRate(totals);
  const duration = avgDuration(totals);
  const referrerLabel = (r: { label: string }) => r.label || "Direct / inconnu";

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{site.name}</h1>
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {site.domain && <span>{site.domain}</span>}
            <ActiveNow count={detail.active} />
          </p>
        </div>
        <RangeTabs basePath={`/sites/${id}`} range={range} />
      </header>

      <div className={cn("space-y-6 transition-opacity", dimmed && "opacity-60")}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Visiteurs" value={formatCount(totals.visitors)}>
            <Delta current={totals.visitors} previous={previous.visitors} />
          </StatTile>
          <StatTile label="Pages vues" value={formatCount(totals.pageviews)}>
            <Delta current={totals.pageviews} previous={previous.pageviews} />
          </StatTile>
          <StatTile label="Taux de rebond" value={bounce === null ? "—" : `${bounce} %`} hint="visites d'une seule page" />
          <StatTile label="Durée moyenne" value={duration === null ? "—" : formatDuration(duration)} hint="par visite" />
        </div>

        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold">Fréquentation — {RANGE_LABEL[range]}</h2>
          <TrafficChart series={detail.series} unit={detail.unit} />
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <BarList title="Pages les plus vues" valueLabel="Visiteurs" rows={detail.pages} empty="Aucune page vue sur cette période." />
          <BarList title="D'où viennent les visiteurs" valueLabel="Visiteurs" rows={detail.referrers} format={referrerLabel} empty="Aucune origine sur cette période." />
          <BarList title="Pays" valueLabel="Visiteurs" rows={detail.countries} format={(r) => (r.label ? countryLabel(r.label) : "Inconnu")} empty="Aucun pays sur cette période." />
          <div className="grid gap-4">
            <BarList title="Appareils" valueLabel="Visiteurs" rows={detail.devices} format={(r) => deviceLabel(r.label)} empty="Aucun appareil sur cette période." />
            <BarList title="Navigateurs" valueLabel="Visiteurs" rows={detail.browsers} format={(r) => browserLabel(r.label)} empty="Aucun navigateur sur cette période." />
          </div>
        </div>

        <p className="text-xs text-muted-foreground">Mis à jour {ago(detail.fetchedAt)} · les chiffres viennent d&apos;Umami, sans cookie ni donnée personnelle.</p>
      </div>

      <SearchSection id={id} range={range} />
      <KeywordsSection id={id} />
      <SeoAgentSection id={id} range={range} />
    </>
  );
}
