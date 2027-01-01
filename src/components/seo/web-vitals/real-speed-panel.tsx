"use client";

import { Gauge, Hourglass } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { RatingBadge as VerdictBadge } from "@/components/seo/audit/speed/rating-badge";
import { EmptyState, InfoTip, SEO_CHART_VARS, SectionHeader, TrendChart, formatLongDate, seoChartColor } from "@/components/seo/ui";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  DEFAULT_WEB_VITALS_PERIOD,
  VITAL_DEVICES,
  VITAL_METRICS,
  WEB_VITALS_PERIODS,
  type VitalMetric,
  type WebVitalMetricSummaryDto,
  type WebVitalsOverviewDto,
  type WebVitalsPeriod,
} from "@/lib/seo/web-vitals/api-types";
import { VITAL_DEVICE_LABELS, VITAL_METRIC_HINTS, VITAL_METRIC_LABELS, formatVitalValue } from "@/lib/seo/web-vitals/labels";
import { fetchOverview } from "./api";
import { findMetric, goodShareLabel, orderPages, pageLabel, panelPhase, samplesLabel, speedSettingStatus, speedSettingsHref, trendDaysWithData, trendSeriesFor } from "./logic";

export const ESTIMATE_NOTE =
  "Comment lire ces chiffres : trois visites sur quatre font mieux que la valeur affichée (appelée « 75e centile »). Elle est estimée à partir de mesures regroupées, donc approchée ; la note (Bon, À améliorer, Mauvais) est exacte.";

/** Nom court d'une mesure pour les en-têtes de tableau (mêmes mots que la vue d'ensemble du site). */
const SHORT_NAMES: Record<VitalMetric, string> = {
  LCP: "Affichage",
  INP: "Réactivité",
  CLS: "Stabilité",
  FCP: "Premier affichage",
  TTFB: "Serveur",
};

function RatingBadge({ metric }: { metric: WebVitalMetricSummaryDto | undefined }) {
  const rating = metric?.rating ?? null;
  return rating ? <VerdictBadge rating={rating} /> : <Badge variant="secondary">Pas de mesure</Badge>;
}

function MetricCell({ metric, value }: { metric: VitalMetric; value: WebVitalMetricSummaryDto | undefined }) {
  return (
    <TableCell label={`${SHORT_NAMES[metric]} (${metric})`} className="align-top">
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 md:flex-col md:items-start">
        <span className="font-medium tabular-nums">{formatVitalValue(metric, value?.p75 ?? null)}</span>
        <RatingBadge metric={value} />
      </span>
    </TableCell>
  );
}

function MetricHeads() {
  return (
    <>
      {VITAL_METRICS.map((m) => (
        <TableHead key={m}>
          {SHORT_NAMES[m]} <span className="font-normal">({m})</span>
        </TableHead>
      ))}
    </>
  );
}

export interface RealSpeedPanelViewProps {
  siteId: string;
  overview: WebVitalsOverviewDto;
  days: WebVitalsPeriod;
  onDays: (d: WebVitalsPeriod) => void;
  refreshing?: boolean;
}

/** Vue du panneau (sans accès réseau). */
export function RealSpeedPanelView({ siteId, overview, days, onDays, refreshing = false }: RealSpeedPanelViewProps) {
  const { summary } = overview;
  const phase = panelPhase(overview.key, summary.hasData);
  const [trendMetric, setTrendMetric] = useState<VitalMetric>("LCP");
  const series = useMemo(() => trendSeriesFor(summary.trend, trendMetric, VITAL_METRIC_LABELS[trendMetric]), [summary.trend, trendMetric]);
  const pages = useMemo(() => orderPages(summary.pages), [summary.pages]);
  const trendDays = trendDaysWithData(summary.trend, trendMetric);
  const status = speedSettingStatus(overview.key, summary.hasData);

  return (
    <div className={cn(SEO_CHART_VARS, "min-w-0 space-y-6")} aria-busy={refreshing || undefined}>
      <SectionHeader
        as="h2"
        title="Vitesse réelle chez vos visiteurs"
        description="Ce que vivent vraiment vos visiteurs, mesuré sur leurs appareils."
        actions={
          <div role="group" aria-label="Période" className="inline-flex rounded-lg border border-border p-0.5">
            {WEB_VITALS_PERIODS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={d === days}
                onClick={() => onDays(d)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11",
                  d === days ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {d} jours
              </button>
            ))}
          </div>
        }
      />

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-card px-4 py-3 text-sm">
        <span className="font-medium">{status.label}</span>
        {status.note && <span className="text-muted-foreground">{status.note}</span>}
        <Link href={speedSettingsHref(siteId)} className="font-medium underline-offset-2 hover:underline">
          Modifier dans Paramètres
        </Link>
      </p>

      {phase === "no-key" && (
        <EmptyState
          icon={Gauge}
          title="La mesure de vitesse réelle n'est pas activée"
          description="Activez-la dans Paramètres, puis collez la balise sur votre site : les premières mesures apparaîtront ici après quelques visites."
          action={
            <Link href={speedSettingsHref(siteId)} className={buttonVariants({ variant: "outline" })}>
              Ouvrir le réglage
            </Link>
          }
        />
      )}

      {phase === "waiting" && (
        <EmptyState
          icon={Hourglass}
          title="En attente des premières mesures"
          description="La mesure est activée, mais aucune visite n'a encore envoyé de mesure sur cette période. Vérifiez que la balise est bien collée dans chaque page, ou essayez une période plus longue."
        />
      )}

      {phase === "data" && (
        <>
          <p className="text-xs text-muted-foreground">
            Du {formatLongDate(summary.from)} au {formatLongDate(summary.to)}.
          </p>

          <section aria-label="Résumé par indicateur" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {VITAL_METRICS.map((m) => {
              const v = findMetric(summary.metrics, m);
              return (
                <div key={m} className="relative space-y-2 rounded-xl border border-border bg-card p-3">
                  <div className="flex items-start justify-between gap-1">
                    <h3 className="text-sm font-medium text-balance">
                      {VITAL_METRIC_LABELS[m]} <span className="text-xs font-normal text-muted-foreground">({m})</span>
                    </h3>
                    <InfoTip label={VITAL_METRIC_LABELS[m]} text={VITAL_METRIC_HINTS[m]} />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums">{formatVitalValue(m, v?.p75 ?? null)}</p>
                  <RatingBadge metric={v} />
                  <p className="text-xs text-muted-foreground">
                    {goodShareLabel(v?.goodShare ?? null)}
                    <br />
                    {samplesLabel(v?.samples ?? 0)}
                  </p>
                </div>
              );
            })}
          </section>

          <p className="text-xs text-pretty text-muted-foreground">{ESTIMATE_NOTE}</p>

          <section aria-label="Par appareil" className="space-y-3">
            <SectionHeader as="h2" title="Par appareil" description="Un même site peut être rapide sur ordinateur et lent sur mobile." />
            <Table mobileCards stickyFirstColumn scrollLabel="Tableau par appareil">
              <TableCaption className="sr-only">Valeur estimée et note de chaque indicateur, par appareil</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Appareil</TableHead>
                  <MetricHeads />
                </TableRow>
              </TableHeader>
              <TableBody>
                {VITAL_DEVICES.map((d) => {
                  const dev = summary.devices.find((x) => x.device === d);
                  const total = dev ? Math.max(0, ...dev.metrics.map((x) => x.samples)) : 0;
                  return (
                    <TableRow key={d}>
                      <TableCell role="rowheader" className="align-top font-medium">
                        {VITAL_DEVICE_LABELS[d]}
                        <span className="block text-xs font-normal text-muted-foreground">{samplesLabel(total)}</span>
                      </TableCell>
                      {VITAL_METRICS.map((m) => (
                        <MetricCell key={m} metric={m} value={dev ? findMetric(dev.metrics, m) : undefined} />
                      ))}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </section>

          <section aria-label="Par page" className="space-y-3">
            <SectionHeader as="h2" title="Pages les plus mesurées" description="Les pages qui reçoivent le plus de mesures, de la plus mesurée à la moins mesurée." />
            {summary.pagesCapped && (
              <p className="text-xs text-muted-foreground text-pretty">
                Certains jours, le site a reçu des mesures de plus de pages distinctes que le plafond quotidien : les pages en trop sont regroupées dans la ligne « autres pages ».
              </p>
            )}
            <Table mobileCards stickyFirstColumn scrollLabel="Tableau par page">
              <TableCaption className="sr-only">Valeur estimée et note de chaque indicateur, par page</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Page</TableHead>
                  <MetricHeads />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pages.map((p) => (
                  <TableRow key={p.path}>
                    <TableCell role="rowheader" className="max-w-64 align-top font-medium break-all">
                      {pageLabel(p)}
                      <span className="block w-full text-xs font-normal text-muted-foreground">{samplesLabel(p.samples)}</span>
                    </TableCell>
                    {VITAL_METRICS.map((m) => (
                      <MetricCell key={m} metric={m} value={findMetric(p.metrics, m)} />
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          <section aria-label="Évolution par jour" className="space-y-3">
            <SectionHeader as="h2" title="Évolution par jour" description="Valeur estimée du jour pour l'indicateur choisi. Les jours sans mesure ne sont pas tracés." />
            <div role="group" aria-label="Indicateur affiché" className="flex flex-wrap gap-1.5">
              {VITAL_METRICS.map((m) => (
                <Button key={m} size="sm" variant={m === trendMetric ? "secondary" : "ghost"} aria-pressed={m === trendMetric} onClick={() => setTrendMetric(m)}>
                  {SHORT_NAMES[m]}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {VITAL_METRIC_LABELS[trendMetric]} ({trendMetric}) : {VITAL_METRIC_HINTS[trendMetric]}
            </p>
            <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
              {trendDays < 2 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Pas encore assez de jours mesurés pour tracer une courbe.</p>
              ) : (
                <TrendChart
                  series={[{ ...series, color: seoChartColor(0) }]}
                  showPrevious={false}
                  height={240}
                  formatValue={(v) => formatVitalValue(trendMetric, v)}
                  emptyLabel="Aucune mesure sur cette période."
                />
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

/** « Vitesse réelle chez vos visiteurs » : charge la synthèse du site et la présente (période, indicateurs, appareils, pages, tendance). */
export function RealSpeedPanel({ siteId }: { siteId: string }) {
  const [days, setDays] = useState<WebVitalsPeriod>(DEFAULT_WEB_VITALS_PERIOD);
  const [attempt, setAttempt] = useState(0);
  const [overview, setOverview] = useState<WebVitalsOverviewDto | null>(null);
  const [outcome, setOutcome] = useState<{ request: string; error: string | null } | null>(null);
  const request = `${siteId}|${days}|${attempt}`;
  const loading = outcome?.request !== request;
  const error = outcome && !loading ? outcome.error : (outcome?.error ?? null);

  useEffect(() => {
    let cancelled = false;
    fetchOverview(siteId, days)
      .then((o) => {
        if (cancelled) return;
        setOverview(o);
        setOutcome({ request, error: null });
      })
      .catch((e: unknown) => !cancelled && setOutcome({ request, error: e instanceof Error ? e.message : "Chargement impossible." }));
    return () => {
      cancelled = true;
    };
  }, [siteId, days, request]);

  if (!overview && loading)
    return (
      <div role="status" aria-busy="true" aria-label="Chargement de la vitesse réelle" className="space-y-3">
        <Skeleton className="h-8 w-72" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {VITAL_METRICS.map((m) => (
            <Skeleton key={m} className="h-32" />
          ))}
        </div>
        <span className="sr-only">Chargement de la vitesse réelle…</span>
      </div>
    );
  if (!overview)
    return (
      <ErrorState
        title="Impossible de charger la vitesse réelle"
        description={error ?? "Chargement impossible."}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  return (
    <div className="space-y-3">
      {error && (
        <Alert variant="error">{error} Les chiffres affichés peuvent dater de la dernière actualisation réussie.</Alert>
      )}
      <RealSpeedPanelView siteId={siteId} overview={overview} days={days} onDays={setDays} refreshing={loading} />
    </div>
  );
}
