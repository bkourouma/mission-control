import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AlertTriangle, Archive, CalendarX, Hourglass, Inbox, Search } from "lucide-react";
import { GscKpiCards, VisitorsKpiCard } from "@/components/seo/dashboard/overview-kpis";
import { ForecastSection } from "@/components/seo/forecast";
import { IndexationOverviewSection } from "@/components/seo/dashboard/indexation-section";
import { InsightsSection, InsightsSkeleton } from "@/components/seo/insights";
import { OVERVIEW_LINK, OverviewPanel, OverviewSkeleton } from "@/components/seo/dashboard/overview-panel";
import { AgentSection, HealthSection, MoversSection, OpenAlertsSection, PositionsSection, SessionsKpiSection, SpeedSection, TopSection } from "@/components/seo/dashboard/overview-sections";
import { screenState } from "@/components/seo/search-console/logic";
import { MetricTrend } from "@/components/seo/search-console/metric-trend";
import { SyncBanner } from "@/components/seo/search-console/sync-banner";
import { supervisorHrefForSite } from "@/components/seo/superviseur/logic";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { PeriodPicker } from "@/components/seo/ui/period-picker";
import { ScopeNote } from "@/components/seo/ui/scope-note";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageShell } from "@/components/ui/page-shell";
import { prisma } from "@/lib/db";
import { safeTaskMarkers } from "@/lib/seo/dashboard";
import { overviewLinks, showEmptyPeriodNotice } from "@/lib/seo/dashboard-overview";
import { getGscBounds, getGscOverview, getGscSyncState } from "@/lib/seo/gsc-queries";
import type { GscDataBounds, GscOverview, GscSyncState } from "@/lib/seo/gsc-queries-types";
import type { TaskMarker } from "@/lib/seo/actions/types";
import { dataEndNote, resolveMixedSourcePeriod, sourceStoppedNote } from "@/lib/seo/data-end";
import { cutGscOverview } from "@/lib/seo/gsc-overview-cut";
import { GSC_LAG_DAYS, buildPeriodParams, formatDayFr, formatRangeFr, parsePeriodParams, todayIso } from "@/lib/seo/period";

export const metadata: Metadata = { title: "Vue d'ensemble" };
// Les données changent à chaque collecte : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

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

  const periodText = `${formatRangeFr(period.current)} (${period.days} ${period.days > 1 ? "jours" : "jour"})`;
  const comparisonText = period.previous ? `comparé à ${formatRangeFr(period.previous)}` : period.key === "all" ? "pas de comparaison pour tout l'historique" : "sans comparaison";

  return (
    <PageShell size="wide">
      <div className="min-w-0 space-y-3">
        <SectionHeader
          title="Vue d'ensemble"
          description={"Vos chiffres dans Google et quoi faire ensuite."}
          actions={
            <Link href={supervisorHrefForSite(site.id)} className={buttonVariants({ variant: "outline" })}>
              <Inbox aria-hidden />
              Voir dans le superviseur
            </Link>
          }
        />
        {/* Barre de période : choix, puis plage affichée et fraîcheur des données sur une ou deux lignes. */}
        <div className="min-w-0 space-y-1.5">
          <PeriodPicker />
          <p className="type-caption text-muted-foreground">
            <span className="font-medium text-foreground">{periodText}</span> · {comparisonText}
            {endNote ? <> · {endNote}</> : null}
          </p>
          {gscReady && gscStoppedAt && (
            <p className="type-caption flex items-start gap-1.5 text-warning">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0">{sourceStoppedNote("Search Console", gscStoppedAt)}</span>
            </p>
          )}
          <ScopeNote scopeRestricted={overview?.scopeRestricted} />
        </div>
      </div>

      {/* Ce qui bloque la lecture passe avant les chiffres. */}
      {archived && <Alert icon={<Archive />} className="py-3">Site archivé : historique conservé, plus de mise à jour.</Alert>}
      {showSyncBanner && syncState && <SyncBanner siteId={site.id} state={syncState} archived={archived} nowIso={nowIso} />}

      {/* Page d'accueil exclue de l'index Google : bandeau critique en tête (inspections déjà enregistrées, aucune lancée). */}
      {!archived && (
        <Suspense fallback={null}>
          <IndexationOverviewSection siteId={site.id} now={now} part="banner" />
        </Suspense>
      )}

      {hasProperty && gscFailed && (
        <Alert variant="error" className="py-3">
          Les données Search Console n&apos;ont pas pu être lues. Le reste de la page n&apos;est pas concerné ; rechargez la page dans un instant.
        </Alert>
      )}

      {!hasProperty && (
        <EmptyState
          bordered
          headingLevel={2}
          icon={<Search />}
          title="Aucune propriété Search Console n'est reliée à ce site"
          description="Search Console est l'outil gratuit de Google qui compte vos clics et vos positions. Reliez-le au site pour voir ces chiffres ici."
          action={
            <Link href={links.settings} className={buttonVariants({ variant: "default" })}>
              Configurer dans les paramètres
            </Link>
          }
        />
      )}
      {hasProperty && !gscFailed && !hasAnyData && !archived && (
        <EmptyState
          bordered
          headingLevel={2}
          icon={<Hourglass />}
          title={syncState?.running ? "La première collecte est en cours…" : "La première collecte est prévue"}
          description="Les chiffres apparaîtront ici dès que Google aura livré les premières données ; la reprise de l'historique peut prendre quelques minutes."
        />
      )}
      {hasProperty && !gscFailed && !hasAnyData && archived && (
        <EmptyState
          bordered
          headingLevel={2}
          icon={<Archive />}
          title="Aucune donnée Search Console"
          description="Ce site est archivé : aucune donnée n'a été collectée et il n'y aura plus de mise à jour."
        />
      )}
      {showEmptyPeriodNotice(view, gscFailed) && (
        <EmptyState
          bordered
          headingLevel={2}
          icon={<CalendarX />}
          title="Aucune donnée Search Console sur cette période"
          description={`Les données stockées vont du ${formatRangeFr({ from: bounds.earliest ?? bounds.latest!, to: bounds.latest! })}. Choisissez une période qui les recoupe, par exemple « Tout ».`}
          action={
            <Link href={`/seo/${encodeURIComponent(site.id)}?${buildPeriodParams({ ...state, key: "all" }).toString()}`} className={buttonVariants({ variant: "outline" })}>
              Voir tout l&apos;historique
            </Link>
          }
        />
      )}

      <section aria-label="Indicateurs clés" className="min-w-0 space-y-3">
        {gscReady && gscOverview && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <GscKpiCards overview={gscOverview} period={gscPeriod} />
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Suspense fallback={<KpiCard label="Sessions organiques" value="" loading />}>
            <SessionsKpiSection siteId={site.id} period={period} settingsHref={links.settings} />
          </Suspense>
          <VisitorsKpiCard siteId={site.id} linked={umamiWebsiteId !== null} periodQuery={periodQuery} settingsHref={links.settings} />
        </div>
      </section>

      {/* Invitation non bloquante à vérifier la présence de l'accueil dans Google : après les chiffres. */}
      {!archived && (
        <Suspense fallback={null}>
          <IndexationOverviewSection siteId={site.id} now={now} part="invite" />
        </Suspense>
      )}

      {/* Constats automatiques (sans appel payant) : chaque constat renvoie vers l'écran qui permet d'agir. */}
      <Suspense fallback={<InsightsSkeleton />}>
        <InsightsSection siteId={site.id} latest={bounds.latest} />
      </Suspense>

      {gscReady && gscOverview && (
        <>
          <OverviewPanel title="Tendance" description="Un indicateur à la fois, jour par jour." href={links.searchConsole} linkLabel="Search Console">
            <MetricTrend series={gscOverview.series} comparing={comparing} markers={markers} />
          </OverviewPanel>

          {/* Côte à côte à partir de 1440 px seulement : en dessous, la colonne du texte devient illisible. */}
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 min-[1440px]:grid-cols-2">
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

      {/* Deux colonnes à partir de 1280 px seulement : en dessous, les tuiles Santé et Vitesse se chevauchaient. */}
      <div className="grid min-w-0 gap-6 xl:grid-cols-2">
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

      <nav aria-label="Écrans détaillés" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-border pt-3">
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
    </PageShell>
  );
}
