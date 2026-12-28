import { Info } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ga4StatusBanner } from "@/components/seo/trafic/ga4-status-banner";
import { LandingPagesTable } from "@/components/seo/trafic/landing-pages-table";
import {
  UmamiSection,
  UmamiVisitorsKpi,
} from "@/components/seo/trafic/umami-section";
import {
  KpiCard,
  PeriodPicker,
  SectionHeader,
  TrendChart,
  formatCount,
  formatPercent,
} from "@/components/seo/ui";
import { DASH } from "@/components/seo/ui/format";
import { ScopeNote } from "@/components/seo/ui/scope-note";
import { buttonVariants } from "@/components/ui/button";
import { PageShell } from "@/components/ui/page-shell";
import {
  formatConversions,
  ga4EndNote,
  gscEndNote,
  ORGANIC_SESSIONS_HELP,
} from "@/components/seo/trafic/format";
import {
  buildPeriodParams,
  formatRangeFr,
  parsePeriodParams,
} from "@/lib/seo/period";
import { safeTaskMarkers } from "@/lib/seo/dashboard";
import { dataEndNote } from "@/lib/seo/data-end";
import { loadTrafficReport, resolveTrafficPeriodWithEnd } from "@/lib/seo/traffic";
import type { TrendSeries } from "@/lib/seo/types";

export const metadata: Metadata = { title: "Trafic organique" };
export const dynamic = "force-dynamic";

const values = (series: TrendSeries | null | undefined) =>
  series?.points.map((p) => p.value);
const previousValues = (series: TrendSeries | null | undefined) =>
  series?.previous?.map((p) => p.value);

export default async function SeoTraficPage({
  params,
  searchParams,
}: PageProps<"/seo/[siteId]/trafic">) {
  const { siteId } = await params;
  // Mêmes valeurs par défaut que PeriodPicker : on ne passe pas de defaults.
  const state = parsePeriodParams(await searchParams);
  const { period, dataEnd, source, lastDays } = await resolveTrafficPeriodWithEnd(siteId, state);
  const report = await loadTrafficReport(siteId, period, { knownLastDays: lastDays });
  if (!report) notFound();
  // Repères des tâches faites sur la période courante affichée (liste vide en cas d'échec de lecture).
  const markers = await safeTaskMarkers(siteId, report.period.current);

  const periodQuery = buildPeriodParams(state).toString();
  const { kpis, trends, ga4 } = report;
  const hasGa4 = kpis.sessions !== null;
  const compare = report.period.compare && report.period.previous !== null;
  const settingsHref = `/seo/${siteId}/parametres`;
  const ga4Hint =
    ga4.state === "NOT_CONFIGURED"
      ? "GA4 non relié"
      : hasGa4
        ? undefined
        : "Aucune donnée GA4 pour l'instant";
  const ga4Href = hasGa4
    ? undefined
    : ga4.state === "NOT_CONFIGURED" || ga4.state === "NO_CREDENTIALS"
      ? settingsHref
      : undefined;

  const ga4Note = ga4EndNote(report);
  const gscNote = gscEndNote(report);
  const sessionsHint = ga4Hint ?? ga4Note ?? "Recherche organique, tous moteurs";
  const periodNote = dataEndNote(dataEnd, source === "GA4" ? "GA4" : "Google");
  const searchSeries: TrendSeries[] = [trends.sessions, trends.clicks].filter(
    (s): s is TrendSeries => s !== null,
  );

  return (
    <PageShell size="wide">
      <SectionHeader
        title="Trafic organique"
        description="Combien de visiteurs arrivent depuis les moteurs de recherche, sur quelles pages, et ce qu'ils y font ensuite."
        actions={
          <Link href={`/seo/${siteId}/search-console#a-traiter`} className={buttonVariants()}>
            Voir quoi améliorer
          </Link>
        }
      />
      <div className="flex flex-col gap-2">
        <PeriodPicker />
        <p className="text-sm text-muted-foreground">
          {formatRangeFr(report.period.current)}
          {compare && report.period.previous ? (
            <> · vs {formatRangeFr(report.period.previous)}</>
          ) : null}
        </p>
        {periodNote ? <p className="text-xs text-muted-foreground">{periodNote}</p> : null}
        <ScopeNote scopeRestricted={report.scopeRestricted} />
        <details className="text-xs text-muted-foreground">
          <summary className="flex w-fit cursor-pointer items-center gap-1.5 rounded-sm py-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
            <Info className="size-3.5 shrink-0" aria-hidden />
            D&apos;où viennent ces chiffres, et pourquoi peuvent-ils différer ?
          </summary>
          <p className="mt-1 max-w-prose text-pretty">
            Search Console est l&apos;outil de Google (ce qui s&apos;affiche et ce qui est cliqué), GA4 est Google Analytics (ce que font les visiteurs, tous moteurs de recherche) et Umami compte toutes les
            visites du site. Un décalage d&apos;un jour est possible : chaque outil compte les jours dans son fuseau horaire (Search Console : heure du Pacifique ; GA4 : fuseau de la propriété ;
            Umami : fuseau du serveur). Search Console publie avec environ 2 jours de retard : la période s&apos;arrête au dernier jour disponible, au plus tard avant-hier.
          </p>
        </details>
      </div>

      <Ga4StatusBanner siteId={siteId} status={ga4} />

      <section
        aria-label="Indicateurs"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <KpiCard
          label="Sessions organiques"
          value={kpis.sessions ? formatCount(kpis.sessions.current) : DASH}
          change={kpis.sessions && compare ? kpis.sessions.change : undefined}
          sparkline={values(trends.sessions)}
          previousSparkline={
            compare ? previousValues(trends.sessions) : undefined
          }
          hint={sessionsHint}
          href={ga4Href}
          help={ORGANIC_SESSIONS_HELP}
        />
        <KpiCard
          label="Conversions"
          value={
            kpis.conversions
              ? formatConversions(kpis.conversions.current)
              : DASH
          }
          change={
            kpis.conversions && compare ? kpis.conversions.change : undefined
          }
          sparkline={values(trends.conversions)}
          previousSparkline={
            compare ? previousValues(trends.conversions) : undefined
          }
          hint={ga4Hint ?? ga4Note ?? undefined}
          href={ga4Href}
          help="Actions importantes réalisées par les visiteurs venus de la recherche (événements de conversion GA4 : formulaire envoyé, appel…)."
        />
        <KpiCard
          label="Taux de conversion"
          value={
            kpis.conversionRate
              ? formatPercent(kpis.conversionRate.current)
              : DASH
          }
          change={
            kpis.conversionRate && compare
              ? kpis.conversionRate.change
              : undefined
          }
          hint={ga4Hint}
          href={ga4Href}
          help="Part des sessions organiques qui ont abouti à une conversion : conversions divisées par sessions."
        />
        <UmamiVisitorsKpi siteId={siteId} periodQuery={periodQuery} />
      </section>

      <section aria-label="Tendance" className="space-y-3">
        <SectionHeader
          title="Tendance"
          as="h2"
          description="Sessions organiques GA4 (tous moteurs de recherche) et clics Search Console (Google seul), jour par jour."
        />
        {gscNote || ga4Note ? (
          <div className="space-y-0.5 text-xs text-muted-foreground">
            {gscNote ? <p>{gscNote}</p> : null}
            {ga4Note ? <p>{ga4Note}</p> : null}
          </div>
        ) : null}
        <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
          <TrendChart
            series={searchSeries}
            showPrevious={compare}
            markers={markers}
            emptyLabel="Aucune donnée de trafic sur cette période."
          />
        </div>
        {hasGa4 && trends.conversions && (
          <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
            <h3 className="mb-2 text-sm font-medium">Conversions par jour</h3>
            <TrendChart
              series={[trends.conversions]}
              showPrevious={compare}
              markers={markers}
              height={180}
            />
          </div>
        )}
      </section>

      <section aria-label="Analyse du trafic organique" className="space-y-3">
        <SectionHeader
          title="Analyse du trafic organique"
          as="h2"
          description="Chaque page d'arrivée : ce que Google affiche (Search Console), puis ce que les visiteurs en font."
          actions={
            !hasGa4 ? (
              <Link
                href={settingsHref}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Relier GA4 pour ajouter sessions et conversions
              </Link>
            ) : undefined
          }
        />
        <LandingPagesTable
          siteId={siteId}
          domain={report.domain}
          periodLabel={report.period.key}
          rows={report.rows}
          totalPages={report.totalPages}
          truncated={report.truncated}
          hasGa4={hasGa4}
          hasGscProperty={report.hasGscProperty}
          hasGscData={report.hasGscData}
          ga4NotSetSessions={report.ga4NotSetSessions}
        />
      </section>

      <UmamiSection siteId={siteId} periodQuery={periodQuery} markers={markers} />
    </PageShell>
  );
}
