"use client";

import { Gauge, Hourglass } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { EmptyState, InfoTip, SEO_CHART_VARS, SectionHeader, TrendChart, seoChartColor } from "@/components/seo/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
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
import { VITAL_DEVICE_LABELS, VITAL_METRIC_HINTS, VITAL_METRIC_LABELS, VITAL_RATING_LABELS, formatVitalValue } from "@/lib/seo/web-vitals/labels";
import { fetchOverview } from "./api";
import { RATING_TONE_CLASS, findMetric, goodShareLabel, orderPages, pageLabel, panelPhase, ratingTone, samplesLabel, speedSettingStatus, speedSettingsHref, trendDaysWithData, trendSeriesFor } from "./logic";

export const ESTIMATE_NOTE =
  "La valeur affichée est le « 75e centile » : trois visites sur quatre font mieux. Elle est estimée à partir de mesures regroupées, donc approchée ; la note (Bon, À améliorer, Mauvais) est exacte.";

function RatingBadge({ metric }: { metric: WebVitalMetricSummaryDto | undefined }) {
  const rating = metric?.rating ?? null;
  return <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-xs font-medium", RATING_TONE_CLASS[ratingTone(rating)])}>{rating ? VITAL_RATING_LABELS[rating] : "Pas de mesure"}</span>;
}

function MetricCell({ metric, value }: { metric: VitalMetric; value: WebVitalMetricSummaryDto | undefined }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="font-medium tabular-nums">{formatVitalValue(metric, value?.p75 ?? null)}</span>
      <RatingBadge metric={value} />
    </div>
  );
}

const TH = "px-3 py-2 text-left text-xs font-medium text-muted-foreground";
const TD = "px-3 py-2 align-top";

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
        description="Ce que vivent vos visiteurs, mesuré sur leurs propres appareils : vitesse d'affichage, réactivité et stabilité des pages."
        actions={
          <div role="group" aria-label="Période" className="inline-flex rounded-lg border border-border p-0.5">
            {WEB_VITALS_PERIODS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={d === days}
                onClick={() => onDays(d)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10",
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
        <EmptyState icon={Gauge} title="La mesure de vitesse réelle n'est pas activée" description="Activez-la dans Paramètres, puis collez la balise sur votre site : les premières mesures apparaîtront ici après quelques visites." />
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
          <p className="text-xs text-muted-foreground text-pretty">
            {ESTIMATE_NOTE} Période : du {summary.from} au {summary.to} (jours UTC).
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

          <section aria-label="Par appareil" className="space-y-3">
            <SectionHeader as="h2" title="Par appareil" description="Un même site peut être rapide sur ordinateur et lent sur mobile." />
            <div className="overflow-x-auto rounded-xl border border-border bg-card" tabIndex={0} role="region" aria-label="Tableau par appareil">
              <table className="w-full min-w-[40rem] border-collapse text-sm">
                <caption className="sr-only">Valeur estimée et note de chaque indicateur, par appareil</caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className={TH}>Appareil</th>
                    {VITAL_METRICS.map((m) => (
                      <th key={m} scope="col" className={TH}>{m}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {VITAL_DEVICES.map((d) => {
                    const dev = summary.devices.find((x) => x.device === d);
                    const total = dev ? Math.max(0, ...dev.metrics.map((x) => x.samples)) : 0;
                    return (
                      <tr key={d} className="border-b border-border last:border-0">
                        <th scope="row" className={cn(TD, "text-left font-medium")}>
                          {VITAL_DEVICE_LABELS[d]}
                          <span className="block text-xs font-normal text-muted-foreground">{samplesLabel(total)}</span>
                        </th>
                        {VITAL_METRICS.map((m) => (
                          <td key={m} className={TD}>
                            <MetricCell metric={m} value={dev ? findMetric(dev.metrics, m) : undefined} />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="Par page" className="space-y-3">
            <SectionHeader as="h2" title="Pages les plus mesurées" description="Les pages qui reçoivent le plus de mesures, de la plus mesurée à la moins mesurée." />
            {summary.pagesCapped && (
              <p className="text-xs text-muted-foreground text-pretty">
                Certains jours, le site a reçu des mesures de plus de pages distinctes que le plafond quotidien : les pages en trop sont regroupées dans la ligne « autres pages ».
              </p>
            )}
            <div className="overflow-x-auto rounded-xl border border-border bg-card" tabIndex={0} role="region" aria-label="Tableau par page">
              <table className="w-full min-w-[44rem] border-collapse text-sm">
                <caption className="sr-only">Valeur estimée et note de chaque indicateur, par page</caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className={TH}>Page</th>
                    {VITAL_METRICS.map((m) => (
                      <th key={m} scope="col" className={TH}>{m}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pages.map((p) => (
                    <tr key={p.path} className="border-b border-border last:border-0">
                      <th scope="row" className={cn(TD, "max-w-64 text-left font-medium break-all")}>
                        {pageLabel(p)}
                        <span className="block text-xs font-normal text-muted-foreground">{samplesLabel(p.samples)}</span>
                      </th>
                      {VITAL_METRICS.map((m) => (
                        <td key={m} className={TD}>
                          <MetricCell metric={m} value={findMetric(p.metrics, m)} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="Évolution par jour" className="space-y-3">
            <SectionHeader as="h2" title="Évolution par jour" description="Valeur estimée du jour pour l'indicateur choisi. Les jours sans mesure ne sont pas tracés." />
            <div role="group" aria-label="Indicateur affiché" className="flex flex-wrap gap-1.5">
              {VITAL_METRICS.map((m) => (
                <Button key={m} size="sm" variant={m === trendMetric ? "default" : "outline"} aria-pressed={m === trendMetric} onClick={() => setTrendMetric(m)}>
                  {m}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{VITAL_METRIC_LABELS[trendMetric]} : {VITAL_METRIC_HINTS[trendMetric]}</p>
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
      <EmptyState
        tone="error"
        title="Impossible de charger la vitesse réelle"
        description={error ?? "Chargement impossible."}
        action={<Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>Réessayer</Button>}
      />
    );
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/5 px-3 py-2 text-sm text-urgent">
          {error} Les chiffres affichés peuvent dater de la dernière actualisation réussie.
        </p>
      )}
      <RealSpeedPanelView siteId={siteId} overview={overview} days={days} onDays={setDays} refreshing={loading} />
    </div>
  );
}
