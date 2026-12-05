import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { AlertTriangle, Archive, CalendarX, Hourglass, Inbox, Search, type LucideIcon } from "lucide-react";
import { GscKpiCards, VisitorsKpiCard } from "@/components/seo/dashboard/overview-kpis";
import { ForecastSection } from "@/components/seo/forecast";
import { IndexationOverviewSection } from "@/components/seo/dashboard/indexation-section";
import { InsightsSection, InsightsSkeleton } from "@/components/seo/insights";
import { OVERVIEW_LINK, OverviewNotice, OverviewPanel, OverviewSkeleton } from "@/components/seo/dashboard/overview-panel";
import { AgentSection, HealthSection, MoversSection, OpenAlertsSection, PositionsSection, SessionsKpiSection, SpeedSection, TopSection } from "@/components/seo/dashboard/overview-sections";
import { screenState } from "@/components/seo/search-console/logic";
import { MetricTrend } from "@/components/seo/search-console/metric-trend";
import { SyncBanner } from "@/components/seo/search-console/sync-banner";
import { supervisorHrefForSite } from "@/components/seo/superviseur/logic";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { PeriodPicker } from "@/components/seo/ui/period-picker";
import { ScopeNote } from "@/components/seo/ui/scope-note";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { prisma } from "@/lib/db";
import { safeTaskMarkers } from "@/lib/seo/dashboard";
import { overviewLinks, showEmptyPeriodNotice } from "@/lib/seo/dashboard-overview";
import { getGscBounds, getGscOverview, getGscSyncState } from "@/lib/seo/gsc-queries";
import type { GscDataBounds, GscOverview, GscSyncState } from "@/lib/seo/gsc-queries-types";
import type { TaskMarker } from "@/lib/seo/actions/types";
import { dataEndNote, resolveMixedSourcePeriod, sourceStoppedNote } from "@/lib/seo/data-end";
import { cutGscOverview } from "@/lib/seo/gsc-overview-cut";
import { GSC_LAG_DAYS, buildPeriodParams, formatDayFr, formatRangeFr, parsePeriodParams, todayIso } from "@/lib/seo/period";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Vue d'ensemble" };
// Les données changent à chaque collecte : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/** Message de bandeau en haut de page (site archivé, lecture en échec). */
function Banner({ icon: Icon, tone = "neutral", children }: { icon: LucideIcon; tone?: "neutral" | "error"; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("flex items-start gap-2 rounded-xl border px-4 py-3 text-sm", tone === "error" ? "border-urgent/40 bg-urgent/5" : "border-border bg-muted/40")}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "error" ? "text-urgent" : "text-muted-foreground")} aria-hidden />
      <p className="min-w-0">{children}</p>
    </div>
  );
}

export default async function SeoVueEnsemblePage({ params, searchParams }: PageProps<"/seo/[siteId]">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, domain: true, gscProperty: true, umamiWebsiteId: true, archivedAt: true },
  });
  if (!site) notFound();

  const archived = site.archivedAt !== null;
  const hasProperty = Boolean(site.gscProperty?.trim());
  const umamiWebsiteId = site.umamiWebsiteId?.trim() || null;
  const state = parsePeriodParams(search);
  const periodQuery = buildPeriodParams(state).toString();
  const links = overviewLinks(site.id, periodQuery);
  const now = new Date();
  const nowIso = now.toISOString();

  // Lecture légère en haut de page : bornes, état de collecte puis GscDay (jamais GscRow).
  let bounds: GscDataBounds = { earliest: null, latest: null };
  let syncState: GscSyncState | null = null;
  let gscFailed = false;
  if (hasProperty) {
    try {
      [bounds, syncState] = await Promise.all([getGscBounds(site.id), getGscSyncState(site.id)]);
    } catch (error) {
      console.error("[seo] vue d'ensemble : lecture Search Console impossible", error);
      gscFailed = true;
    }
  }
  // Période ramenée au dernier jour importé : jamais de jour tracé à 0 après la fin des données.
  const { period, dataEnd, stale } = resolveMixedSourcePeriod({
    ...state,
    today: todayIso(now, "America/Los_Angeles"),
    lagDays: GSC_LAG_DAYS,
    earliest: bounds.earliest ?? undefined,
    latest: bounds.latest,
  });
  const endNote = dataEndNote(dataEnd, "Google");
  const hasAnyData = bounds.latest !== null;
  // Search Console arrêtée depuis longtemps (période non décalée) : ses blocs s'arrêtent au dernier jour importé et sans comparaison.
  const gscStoppedAt = stale ? bounds.latest : null;
  const gscPeriod = gscStoppedAt ? { ...period, previous: null } : period;
  const comparing = gscPeriod.previous !== null;

  let overview: GscOverview | null = null;
  if (hasProperty && !gscFailed && hasAnyData) {
    try {
      overview = await getGscOverview(site.id, period);
    } catch (error) {
      console.error("[seo] vue d'ensemble : lecture des totaux impossible", error);
      gscFailed = true;
    }
  }
  const view = screenState({ gscProperty: site.gscProperty, hasAnyData, periodHasData: overview?.hasData ?? false });
  const gscReady = view === "ready" && overview !== null;
  const gscOverview = overview && gscStoppedAt ? cutGscOverview(overview, gscStoppedAt) : overview;

  // Repères de réalisation (tâches faites) sur la courbe ; une lecture en échec donne une liste vide (déjà rattrapée).
  const markers: TaskMarker[] = gscReady ? await safeTaskMarkers(site.id, period.current) : [];

  const showSyncBanner = syncState !== null && !archived && (syncState.running || !syncState.backfillDone || syncState.latest?.status === "FAILED");

  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <div className="min-w-0 space-y-3">
        <SectionHeader
          title="Vue d'ensemble"
          description={`L'essentiel de la performance de ${site.domain} dans Google.`}
          actions={
            <Link href={supervisorHrefForSite(site.id)} className={cn(buttonVariants({ variant: "outline" }), "h-8 pointer-coarse:h-10")}>
              <Inbox aria-hidden />
              Voir dans le superviseur
            </Link>
          }
        />
        <PeriodPicker />
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{formatRangeFr(period.current)}</span> ({period.days} {period.days > 1 ? "jours" : "jour"})
          {period.previous ? <> · comparé à {formatRangeFr(period.previous)}</> : period.key === "all" ? " · pas de comparaison pour tout l'historique" : " · sans comparaison"}
        </p>
        {endNote ? <p className="text-xs text-muted-foreground">{endNote}</p> : null}
        <ScopeNote scopeRestricted={overview?.scopeRestricted} />
      </div>

      {archived && <Banner icon={Archive}>Site archivé : historique conservé, plus de mise à jour.</Banner>}
      {showSyncBanner && syncState && <SyncBanner siteId={site.id} state={syncState} archived={archived} nowIso={nowIso} />}

      {/* Page d'accueil exclue de l'index Google : bandeau critique en tête (inspections déjà enregistrées, aucune lancée). */}
      {!archived && (
        <Suspense fallback={null}>
          <IndexationOverviewSection siteId={site.id} now={now} />
        </Suspense>
      )}

      {!hasProperty && (
        <OverviewNotice
          icon={Search}
          title="Aucune propriété Search Console n'est reliée à ce site"
          action={
            <Link href={links.settings} className={cn(buttonVariants({ variant: "default" }))}>
              Configurer dans les paramètres
            </Link>
          }
        >
          <p>Indiquez la propriété Search Console du site pour recevoir ses clics, ses impressions et ses positions dans Google.</p>
        </OverviewNotice>
      )}
      {hasProperty && gscFailed && (
        <Banner icon={AlertTriangle} tone="error">
          Les données Search Console n&apos;ont pas pu être lues. Le reste de la page n&apos;est pas concerné ; rechargez la page dans un instant.
        </Banner>
      )}
      {hasProperty && !gscFailed && !hasAnyData && !archived && (
        <OverviewNotice icon={Hourglass} title={syncState?.running ? "La première collecte est en cours…" : "La première collecte est prévue"}>
          <p>Les chiffres apparaîtront ici dès que Google aura livré les premières données ; la reprise de l&apos;historique peut prendre quelques minutes.</p>
        </OverviewNotice>
      )}
      {hasProperty && !gscFailed && !hasAnyData && archived && (
        <OverviewNotice icon={Archive} title="Aucune donnée Search Console">
          <p>Ce site est archivé : aucune donnée n&apos;a été collectée et il n&apos;y aura plus de mise à jour.</p>
        </OverviewNotice>
      )}
      {showEmptyPeriodNotice(view, gscFailed) && (
        <OverviewNotice icon={CalendarX} title="Aucune donnée Search Console sur cette période">
          <p>
            Les données stockées vont du {formatRangeFr({ from: bounds.earliest ?? bounds.latest!, to: bounds.latest! })}. Choisissez une période qui les recoupe, par exemple « Tout ».
          </p>
        </OverviewNotice>
      )}

      {/* Constats automatiques (sans appel payant), en tête : chaque constat renvoie vers l'écran qui permet d'agir. */}
      <Suspense fallback={<InsightsSkeleton />}>
        <InsightsSection siteId={site.id} latest={bounds.latest} />
      </Suspense>

      {gscReady && gscStoppedAt && <p className="text-xs text-muted-foreground">{sourceStoppedNote("Search Console", gscStoppedAt)}</p>}

      <section aria-label="Indicateurs clés" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {gscReady && gscOverview && <GscKpiCards overview={gscOverview} period={gscPeriod} />}
        <Suspense fallback={<KpiCard label="Sessions organiques" value="" loading />}>
          <SessionsKpiSection siteId={site.id} period={period} settingsHref={links.settings} />
        </Suspense>
        <VisitorsKpiCard siteId={site.id} linked={umamiWebsiteId !== null} periodQuery={periodQuery} settingsHref={links.settings} />
      </section>

      {gscReady && gscOverview && (
        <>
          <OverviewPanel title="Tendance" description="Un indicateur à la fois, jour par jour." href={links.searchConsole} linkLabel="Search Console">
            <MetricTrend series={gscOverview.series} comparing={comparing} markers={markers} />
          </OverviewPanel>

          <div className="grid min-w-0 gap-6 lg:grid-cols-2">
            <OverviewPanel title="Meilleures pages" description="Les pages les plus cliquées de la période." href={links.pages}>
              <Suspense fallback={<OverviewSkeleton className="h-72" />}>
                <TopSection siteId={site.id} period={gscPeriod} dimension="page" />
              </Suspense>
            </OverviewPanel>
            <OverviewPanel title="Meilleures requêtes" description="Les recherches qui amènent le plus de clics." href={links.queries}>
              <Suspense fallback={<OverviewSkeleton className="h-72" />}>
                <TopSection siteId={site.id} period={gscPeriod} dimension="query" />
              </Suspense>
            </OverviewPanel>
          </div>

          <OverviewPanel title="Hausses et baisses" description="Variation des clics entre la période précédente et la période affichée." href={links.searchConsole} linkLabel="Search Console">
            {comparing ? (
              <Suspense fallback={<OverviewSkeleton className="h-64" />}>
                <MoversSection siteId={site.id} period={period} />
              </Suspense>
            ) : (
              <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                {gscStoppedAt
                  ? `Pas de comparaison : les données Search Console s'arrêtent au ${formatDayFr(gscStoppedAt)}.`
                  : period.key === "all"
                  ? "Pas de comparaison possible sur tout l'historique : choisissez une période plus courte."
                  : "Activez « Comparer à la période précédente » pour voir les plus fortes hausses et baisses."}
              </p>
            )}
          </OverviewPanel>
        </>
      )}

      {/* Estimation des clics hebdomadaires : la section ne rend rien sans 12 semaines d'historique. */}
      {hasProperty && !gscFailed && hasAnyData && (
        <Suspense fallback={<OverviewSkeleton className="h-80" />}>
          <ForecastSection siteId={site.id} links={links} />
        </Suspense>
      )}

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Suspense fallback={<OverviewSkeleton className="h-56" />}>
          <PositionsSection siteId={site.id} links={links} nowIso={nowIso} />
        </Suspense>
        <Suspense fallback={<OverviewSkeleton className="h-56" />}>
          <AgentSection umamiWebsiteId={umamiWebsiteId} links={links} />
        </Suspense>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Suspense fallback={<OverviewSkeleton className="h-44" />}>
          <HealthSection siteId={site.id} links={links} />
        </Suspense>
        <Suspense fallback={<OverviewSkeleton className="h-44" />}>
          <SpeedSection siteId={site.id} links={links} />
        </Suspense>
      </div>

      <Suspense fallback={<OverviewSkeleton className="h-44" />}>
        <OpenAlertsSection siteId={site.id} nowIso={nowIso} />
      </Suspense>

      <nav aria-label="Écrans détaillés" className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-3">
        <Link href={links.searchConsole} className={OVERVIEW_LINK}>
          Search Console
        </Link>
        <Link href={links.trafic} className={OVERVIEW_LINK}>
          Trafic organique
        </Link>
        <Link href={links.positions} className={OVERVIEW_LINK}>
          Positions
        </Link>
        <Link href={links.agent} className={OVERVIEW_LINK}>
          Agent SEO
        </Link>
      </nav>
    </div>
  );
}
