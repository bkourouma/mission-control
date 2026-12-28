import { kpiChange, sparkValues } from "@/components/seo/search-console/logic";
import { ga4EndNote, ORGANIC_SESSIONS_HELP } from "@/components/seo/trafic/format";
import { UmamiVisitorsKpi } from "@/components/seo/trafic/umami-section";
import { DASH, formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { ga4EmptyHint } from "@/lib/seo/dashboard-overview";
import type { GscMetricKey, GscOverview } from "@/lib/seo/gsc-queries-types";
import type { TrafficReport } from "@/lib/seo/traffic-types";
import type { ResolvedPeriod, TrendSeries } from "@/lib/seo/types";

/** Les quatre indicateurs Search Console (lecture légère GscDay), avec mini-courbes et variation vs période précédente. */
export function GscKpiCards({ overview, period }: { overview: GscOverview; period: ResolvedPeriod }) {
  const comparing = period.previous !== null;
  const spark = (m: GscMetricKey) => ({
    sparkline: sparkValues(overview.series[m].points, m),
    previousSparkline: comparing ? sparkValues(overview.series[m].previous, m) : undefined,
  });
  const t = overview.totals;
  const posChange = kpiChange(t.position, comparing);
  return (
    <>
      <KpiCard label="Clics" help="Nombre de fois où une personne a cliqué sur votre site depuis les résultats de Google." value={formatCount(t.clicks.current, { compact: true })} change={kpiChange(t.clicks, comparing)} {...spark("clicks")} />
      <KpiCard label="Impressions" help="Nombre de fois où votre site s'est affiché dans les résultats de Google, même sans clic." value={formatCount(t.impressions.current, { compact: true })} change={kpiChange(t.impressions, comparing)} {...spark("impressions")} />
      <KpiCard label="CTR" help="Taux de clic : la part des affichages (impressions) qui ont donné un clic. 2 % = 2 clics pour 100 affichages." hint="Part des affichages suivis d'un clic" value={formatPercent(t.ctr.current, 1)} change={kpiChange(t.ctr, comparing)} {...spark("ctr")} />
      <KpiCard
        label="Position moyenne"
        value={formatPosition(t.position.current, 1)}
        change={posChange}
        deltaMode="absolute"
        deltaAbsolute={posChange}
        invertDelta
        hint="Plus petit = mieux classé"
        help="Place moyenne de votre site dans les résultats de Google, pondérée par les impressions. 1 = tout en haut."
        {...spark("position")}
      />
    </>
  );
}

const values = (series: TrendSeries | null | undefined) => series?.points.map((p) => p.value);
const previousValues = (series: TrendSeries | null | undefined) => series?.previous?.map((p) => p.value);

/** Carte « Sessions organiques » (GA4) : chiffre si GA4 a des données, sinon indice et lien vers les paramètres si besoin. */
export function SessionsKpiCard({ report, settingsHref, compare }: { report: TrafficReport | null; settingsHref: string; compare: boolean }) {
  const sessions = report?.kpis.sessions ?? null;
  if (!report || !sessions) {
    const { hint, needsSettings } = ga4EmptyHint(report?.ga4.state);
    return <KpiCard label="Sessions organiques" value={DASH} hint={hint} href={needsSettings ? settingsHref : undefined} help={ORGANIC_SESSIONS_HELP} />;
  }
  return (
    <KpiCard
      label="Sessions organiques"
      value={formatCount(sessions.current, { compact: true })}
      change={compare && sessions.previous !== null ? sessions.change : undefined}
      sparkline={values(report.trends.sessions)}
      previousSparkline={compare ? previousValues(report.trends.sessions) : undefined}
      hint={ga4EndNote(report) ?? "Recherche organique, tous moteurs"}
      help={ORGANIC_SESSIONS_HELP}
    />
  );
}

/** Carte « Visiteurs Umami » : lecture côté navigateur quand le site est relié, invitation sinon. */
export function VisitorsKpiCard({ siteId, linked, periodQuery, settingsHref }: { siteId: string; linked: boolean; periodQuery: string; settingsHref: string }) {
  if (!linked) return <KpiCard label="Visiteurs Umami" value={DASH} hint="Umami non relié : à relier dans les paramètres" help="Nombre de personnes venues sur le site, mesuré par Umami, un outil de statistiques de visites." href={settingsHref} />;
  return <UmamiVisitorsKpi siteId={siteId} periodQuery={periodQuery} />;
}
