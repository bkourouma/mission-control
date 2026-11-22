"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { countryLabel, deviceLabel, type MetricRow } from "@/lib/analytics";
import type { UmamiSectionDto } from "@/lib/seo/traffic-types";
import type { MetricDelta } from "@/lib/seo/types";
import { DeltaBadge, InfoTip, KpiCard, SectionHeader, TrendChart, formatCount, formatPercent } from "@/components/seo/ui";
import type { ChartMarker } from "@/components/seo/ui/chart-math";
import { DASH } from "@/components/seo/ui/format";
import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { cn } from "@/lib/utils";

/** Charge la section Umami (une seule requête partagée entre la section et la carte d'indicateur). */
function useUmamiSection(siteId: string, periodQuery: string) {
  return useQuery({
    queryKey: ["seo-trafic-umami", siteId, periodQuery],
    queryFn: () => api<UmamiSectionDto>(`/api/seo/${siteId}/trafic/umami${periodQuery ? `?${periodQuery}` : ""}`),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

/** Indice court affiché à la place d'un chiffre quand Umami n'est pas lisible. */
function unavailableHint(data: UmamiSectionDto | undefined, failed: boolean): string {
  if (failed || !data) return "Umami n'a pas répondu";
  switch (data.state) {
    case "NOT_LINKED":
      return "Site non relié à Umami";
    case "NOT_CONFIGURED":
      return "Umami non configuré";
    case "UNAVAILABLE":
      return "Umami indisponible";
    default:
      return "";
  }
}

/** Carte « Visiteurs Umami » pour le haut de page : cohérente dans tous les états. */
export function UmamiVisitorsKpi({ siteId, periodQuery }: { siteId: string; periodQuery: string }) {
  const { data, isPending, isError } = useUmamiSection(siteId, periodQuery);
  if (isPending) return <KpiCard label="Visiteurs Umami" value="" loading />;
  if (isError || !data || data.state !== "OK") {
    return <KpiCard label="Visiteurs Umami" value={DASH} hint={unavailableHint(data, isError)} help="Personnes différentes qui ont visité le site, tous canaux confondus (mesure Umami)." />;
  }
  const points = data.visitsSeries.points.map((p) => p.value);
  const previous = data.visitsSeries.previous?.map((p) => p.value);
  return (
    <KpiCard
      label="Visiteurs Umami"
      value={formatCount(data.visitors.current)}
      change={data.visitors.previous === null ? undefined : data.visitors.change}
      sparkline={points}
      previousSparkline={previous}
      help="Personnes différentes qui ont visité le site, tous canaux confondus (mesure Umami)."
    />
  );
}

/** Section « Visites Umami » de l'écran Trafic. */
export function UmamiSection({ siteId, periodQuery, markers }: { siteId: string; periodQuery: string; markers?: ChartMarker[] }) {
  const { data, isPending, isError, isFetching, refetch } = useUmamiSection(siteId, periodQuery);

  return (
    <section aria-label="Visites Umami" className={cn(SEO_CHART_VARS, "flex min-w-0 flex-col gap-4")}>
      <SectionHeader
        as="h2"
        title="Visites Umami"
        description="Visiteurs réels du site, mesurés par Umami (tous canaux, pas seulement la recherche Google)."
      />
      {isPending ? (
        <UmamiSkeleton />
      ) : isError || !data ? (
        <Notice
          title="Umami n'a pas répondu"
          text="La lecture des visites a échoué. Le reste de la page n'est pas concerné."
          action={<RetryButton onClick={() => void refetch()} busy={isFetching} />}
        />
      ) : data.state === "NOT_LINKED" ? (
        <Notice
          title="Ce site n'est pas relié à Umami"
          text="Choisissez le site Umami correspondant dans les paramètres pour afficher ses visites ici."
          action={
            <Link href={`/seo/${siteId}/parametres`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:min-h-10")}>
              Ouvrir les paramètres
            </Link>
          }
        />
      ) : data.state === "NOT_CONFIGURED" ? (
        <Notice title="Umami n'est pas configuré sur le serveur" text="L'adresse et le compte de lecture d'Umami ne sont pas renseignés : les visites ne peuvent pas être affichées." />
      ) : data.state === "UNAVAILABLE" ? (
        <Notice title="Umami est indisponible" text={data.message} action={<RetryButton onClick={() => void refetch()} busy={isFetching} />} />
      ) : (
        <UmamiContent data={data} markers={markers} />
      )}
    </section>
  );
}

function RetryButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={busy} className="pointer-coarse:min-h-10">
      {busy ? "Nouvel essai…" : "Réessayer"}
    </Button>
  );
}

function Notice({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border bg-card p-4">
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{text}</p>
      </div>
      {action}
    </div>
  );
}

function UmamiSkeleton() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Chargement des visites Umami">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-64" />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-44" />
        ))}
      </div>
    </div>
  );
}

function Indicator({ label, metric, help }: { label: string; metric: MetricDelta; help?: string }) {
  return (
    <div className="relative flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-4">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {help ? <InfoTip label={label} text={help} /> : null}
      </p>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatCount(metric.current)}</p>
      {metric.previous !== null && (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <DeltaBadge change={metric.change} />
          <span>vs période préc.</span>
        </p>
      )}
    </div>
  );
}

function UmamiContent({ data, markers }: { data: Extract<UmamiSectionDto, { state: "OK" }>; markers?: ChartMarker[] }) {
  const hasPrevious = Boolean(data.visitsSeries.previous);
  const total = data.visitors.current;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Indicator label="Visiteurs" help="Personnes différentes qui ont visité le site sur la période." metric={data.visitors} />
        <Indicator label="Visites" help="Nombre de venues sur le site ; une même personne peut en faire plusieurs." metric={data.visits} />
        <Indicator label="Pages vues" help="Nombre total de pages affichées, toutes visites confondues." metric={data.pageviews} />
      </div>
      <div className="min-w-0 rounded-xl border border-border bg-card p-4">
        <h3 className="mb-2 text-sm font-medium">Visites par jour</h3>
        <TrendChart series={[data.visitsSeries]} showPrevious={hasPrevious} markers={markers} height={240} emptyLabel="Aucune visite sur cette période." />
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <BarList title="Sources de trafic" rows={data.sources} total={total} labelOf={(l) => l || "Direct"} unavailable={data.sourcesAvailable === false} unavailableText="Sources de trafic indisponibles (l'API Umami n'a pas répondu pour cette dimension)." />
        <BarList title="Pays" rows={data.countries} total={total} labelOf={(l) => (l ? countryLabel(l) : "Inconnu")} />
        <BarList title="Appareils" rows={data.devices} total={total} labelOf={(l) => (l ? deviceLabel(l) : "Inconnu")} />
      </div>
    </div>
  );
}

/** Liste en barres : valeur et part (en %) de chaque ligne, rapportée au nombre de visiteurs (au moins la somme affichée). */
function BarList({ title, rows, total, labelOf, unavailable, unavailableText }: { title: string; rows: MetricRow[]; total: number; labelOf: (label: string) => string; unavailable?: boolean; unavailableText?: string }) {
  const denominator = Math.max(total, rows.reduce((n, r) => n + r.value, 0));
  return (
    <div className="min-w-0 rounded-xl border border-border bg-card p-4">
      <h3 className="mb-3 text-sm font-medium">{title}</h3>
      {unavailable ? (
        <p className="text-sm text-amber-600 dark:text-amber-400">{unavailableText || "Données temporairement indisponibles."}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune donnée sur cette période.</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {rows.map((row) => {
            const share = denominator > 0 ? row.value / denominator : 0;
            const label = labelOf(row.label);
            return (
              <li key={row.label || "(vide)"} className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate" title={label}>
                    {label}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    <span className="font-medium text-foreground">{formatCount(row.value)}</span> · {formatPercent(share, 0)}
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" role="presentation">
                  <div className="h-full rounded-full bg-[var(--seo-chart-1,var(--chart-1))]" style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
