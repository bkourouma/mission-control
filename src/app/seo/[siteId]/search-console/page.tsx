import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Archive, CalendarX, ChevronDown, Hourglass, Search, type LucideIcon } from "lucide-react";
import { BrandTermsSection } from "@/components/seo/search-console/brand-terms-section";
import { ActionTabs } from "@/components/seo/search-console/action-tabs";
import { BrandToggle } from "@/components/seo/search-console/brand-toggle";
import { LastImpressionNotice } from "@/components/seo/search-console/last-impression-notice";
import { DimensionTabs } from "@/components/seo/search-console/dimension-tables";
import { ACTION_PARAM, ONGLET_PARAM, brandNoteText, brandShareChange, kpiChange, parseActionTab, parseOnglet, screenState, sparkValues } from "@/components/seo/search-console/logic";
import { MetricTrend } from "@/components/seo/search-console/metric-trend";
import { SyncBanner } from "@/components/seo/search-console/sync-banner";
import { formatCount, formatPercent, formatPosition, pointsUnit } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { PeriodPicker } from "@/components/seo/ui/period-picker";
import { ScopeNote } from "@/components/seo/ui/scope-note";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { prisma } from "@/lib/db";
import { BRAND_PARAM, parseBrandMode, type BrandFilter, type BrandMode } from "@/lib/seo/gsc-brand";
import { getBrandTerms } from "@/lib/seo/gsc-brand-store";
import { getGscBounds, getGscBrandShare, getGscOverview, getGscSyncState, type GscBrandShare } from "@/lib/seo/gsc-queries";
import type { GscMetricKey, GscOverview } from "@/lib/seo/gsc-queries-types";
import { dataEndNote, resolveDataPeriod } from "@/lib/seo/data-end";
import { lastImpressionNotice, type LastImpressionNotice as LastImpressionNoticeModel } from "@/lib/seo/indexation/last-impression";
import { getLastImpressionDay } from "@/lib/seo/indexation/read";
import { GSC_LAG_DAYS, formatRangeFr, parsePeriodParams, todayIso } from "@/lib/seo/period";
import type { ResolvedPeriod } from "@/lib/seo/types";
import { cn } from "@/lib/utils";
import { CannibalSection, DeclineSection, StrikingSection } from "./opportunity-sections";
import { CtrSection, DimensionSection, MoversSection } from "./sections";

export const metadata: Metadata = { title: "Search Console" };
// Les données changent à chaque collecte : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

function Notice({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode }) {
  return <EmptyState bordered headingLevel={2} icon={<Icon />} title={title} description={children} action={action} />;
}

/** Section de la page : un titre, une phrase, puis le contenu (les tableaux et graphiques portent leur propre cadre). */
function Panel({ id, title, description, children }: { id?: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} className="min-w-0 scroll-mt-20 space-y-3">
      <SectionHeader as="h2" title={title} description={description} />
      {children}
    </section>
  );
}

const CHART_CARD = "min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4";

/** Squelettes de hauteur voisine des sections, affichés pendant leur lecture. */
function SectionSkeleton({ className }: { className: string }) {
  return <Skeleton className={cn("w-full rounded-lg", className)} aria-busy="true" />;
}

function Kpis({ overview, period, brandShare, hasTerms }: { overview: GscOverview; period: ResolvedPeriod; brandShare: GscBrandShare; hasTerms: boolean }) {
  const comparing = period.previous !== null;
  const spark = (m: GscMetricKey) => ({
    sparkline: sparkValues(overview.series[m].points, m),
    previousSparkline: comparing ? sparkValues(overview.series[m].previous, m) : undefined,
  });
  const t = overview.totals;
  const posChange = kpiChange(t.position, comparing);
  const shareDiff = comparing ? brandShareChange(brandShare.share, brandShare.previousShare) : null;
  return (
    <section aria-label="Indicateurs clés" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <KpiCard label="Clics" help="Nombre de fois où un internaute a cliqué sur votre site depuis les résultats de Google." value={formatCount(t.clicks.current, { compact: true })} change={kpiChange(t.clicks, comparing)} {...spark("clicks")} />
      <KpiCard label="Impressions" help="Nombre de fois où une page de votre site est apparue dans les résultats de Google, même sans clic." value={formatCount(t.impressions.current, { compact: true })} change={kpiChange(t.impressions, comparing)} {...spark("impressions")} />
      <KpiCard label="CTR" help="Taux de clic : clics divisés par impressions. Plus il est élevé, plus vos titres et extraits donnent envie de cliquer." value={formatPercent(t.ctr.current, 1)} change={kpiChange(t.ctr, comparing)} {...spark("ctr")} />
      <KpiCard
        label="Position moyenne"
        value={formatPosition(t.position.current, 1)}
        change={posChange}
        deltaMode="absolute"
        deltaAbsolute={posChange}
        invertDelta
        help="Rang moyen de votre site dans les résultats de Google : 1 est la meilleure place."
        hint="Plus petit = mieux classé"
        {...spark("position")}
      />
      <KpiCard
        className="col-span-2 lg:col-span-1"
        label="Part de la marque dans les clics"
        value={hasTerms && brandShare.share !== null ? formatPercent(brandShare.share, 1) : "—"}
        {...(comparing && shareDiff !== null
          ? { change: shareDiff, deltaMode: "absolute" as const, deltaAbsolute: shareDiff, deltaUnit: pointsUnit(shareDiff) }
          : {})}
        help="Part des clics venant de recherches qui contiennent votre nom ou vos termes de marque. Les clics des requêtes masquées par Google ne sont pas comptés comme marque."
        hint={hasTerms ? (brandShare.share === null ? "Aucun clic sur cette période" : undefined) : "Ajoutez vos termes de marque pour la calculer"}
      />
    </section>
  );
}

export default async function SeoSearchConsolePage({ params, searchParams }: PageProps<"/seo/[siteId]/search-console">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, gscProperty: true, archivedAt: true, domain: true } });
  if (!site) notFound();

  const archived = site.archivedAt !== null;
  const hasProperty = Boolean(site.gscProperty?.trim());
  const state = parsePeriodParams(search);
  const onglet = parseOnglet(search[ONGLET_PARAM]);
  const actionTab = parseActionTab(search[ACTION_PARAM]);
  const brandMode: BrandMode = parseBrandMode(search[BRAND_PARAM]);

  const heading = (actions?: ReactNode) => (
    <div className="min-w-0 space-y-3">
      <SectionHeader
        title="Search Console"
        description={`Ce que Google montre de ${site.domain} : combien de fois le site apparaît dans les résultats, combien de fois on clique, et à quelle place.`}
        actions={actions}
      />
      {hasProperty && <PeriodPicker />}
    </div>
  );
  const header = heading();

  if (!hasProperty) {
    return (
      <PageShell size="wide">
        {header}
        <Notice
          icon={Search}
          title="Ce site n'est pas encore relié à Search Console"
          action={
            <Link href={`/seo/${site.id}/parametres`} className={buttonVariants()}>
              Relier le site dans les paramètres
            </Link>
          }
        >
          Search Console est l&apos;outil gratuit de Google qui mesure votre visibilité. Indiquez la propriété Search Console de ce site (un domaine ou une adresse avec préfixe) pour recevoir ses
          clics, ses impressions et ses positions.
        </Notice>
      </PageShell>
    );
  }

  const nowIso = new Date().toISOString();
  const [bounds, syncState] = await Promise.all([getGscBounds(site.id), getGscSyncState(site.id)]);
  // Période ramenée au dernier jour importé : jamais de jour tracé à 0 après la fin des données.
  const { period, dataEnd } = resolveDataPeriod({
    ...state,
    today: todayIso(new Date(), "America/Los_Angeles"),
    lagDays: GSC_LAG_DAYS,
    earliest: bounds.earliest ?? undefined,
    latest: bounds.latest,
  });
  const endNote = dataEndNote(dataEnd, "Google");

  const banner = <SyncBanner siteId={site.id} state={syncState} archived={archived} nowIso={nowIso} />;
  const hasAnyData = bounds.latest !== null;

  if (!hasAnyData) {
    return (
      <PageShell size="wide">
        {header}
        {banner}
        {archived ? (
          <Notice icon={Archive} title="Site archivé : aucune donnée Search Console">
            Ce site est archivé : aucune donnée n&apos;a été collectée et il n&apos;y aura plus de mise à jour.
          </Notice>
        ) : (
          <Notice icon={Hourglass} title={syncState.running ? "La première collecte est en cours…" : "La première collecte est prévue"}>
            Les chiffres apparaîtront ici dès que Google aura livré les premières données. La collecte reprend jusqu&apos;à 16 mois d&apos;historique ; elle peut prendre quelques minutes.
          </Notice>
        )}
      </PageShell>
    );
  }

  // Collecte à jour mais plus aucune impression depuis au moins 7 jours : on le dit en clair, avec un lien vers l'indexation.
  let noImpression: LastImpressionNoticeModel | null = null;
  if (!archived) {
    try {
      const lastSuccess = syncState.lastSuccess;
      const collectedTo = [lastSuccess?.rangeTo ?? null, bounds.latest].filter((d): d is string => d !== null).sort().at(-1) ?? null;
      const now = new Date(nowIso);
      noImpression = lastImpressionNotice({
        lastImpressionDay: await getLastImpressionDay(site.id),
        collectedTo,
        lastSuccessAt: lastSuccess ? (lastSuccess.finishedAt ?? lastSuccess.startedAt) : null,
        hasAnyData,
        today: todayIso(now),
        now,
      });
    } catch (error) {
      console.error("[seo] Search Console : dernière impression illisible", error instanceof Error ? error.name : "erreur");
    }
  }
  const impressionNotice = noImpression ? <LastImpressionNotice siteId={site.id} notice={noImpression} /> : null;

  const comparing = period.previous !== null;
  // Lecture légère (GscDay) : le haut de page. Les lectures lourdes se font dans les sections, sous <Suspense>.
  const brandDto = await getBrandTerms(site.id);
  const brandTerms = brandDto?.terms ?? [];
  const hasTerms = brandTerms.length > 0;
  // Sans terme enregistré, le filtre de marque est ignoré (la bascule est désactivée) : aucune requête ne serait « de marque ».
  const effectiveMode: BrandMode = hasTerms ? brandMode : "all";
  const brand: BrandFilter | null = effectiveMode === "all" ? null : { mode: effectiveMode, terms: brandTerms };
  const baseOverview = await getGscOverview(site.id, period);
  // La vue d'ensemble « Tout » n'est lue qu'une fois : ses clics servent de total à la part de marque ; le filtre de marque en lit une seconde.
  const [brandShare, overview] = await Promise.all([
    getGscBrandShare(site.id, period, brandTerms, baseOverview.totals.clicks),
    brand ? getGscOverview(site.id, period, { brand }) : Promise.resolve(baseOverview),
  ]);

  const view = screenState({ gscProperty: site.gscProperty, hasAnyData, periodHasData: baseOverview.hasData });

  const periodLine = (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{formatRangeFr(period.current)}</span> ({period.days} {period.days > 1 ? "jours" : "jour"})
        {period.previous ? <> · comparé à {formatRangeFr(period.previous)}</> : period.key === "all" ? " · pas de comparaison pour tout l'historique" : " · sans comparaison"}
      </p>
      {endNote ? <p className="text-xs text-muted-foreground">{endNote}</p> : null}
    </div>
  );

  if (view === "empty-period") {
    return (
      <PageShell size="wide">
        {header}
        {periodLine}
        {banner}
        {impressionNotice}
        <Notice icon={CalendarX} title="Aucune donnée sur cette période">
          Les données stockées vont du {formatRangeFr({ from: bounds.earliest ?? bounds.latest!, to: bounds.latest! })}. Choisissez une période qui les recoupe, par exemple « Tout ».
        </Notice>
      </PageShell>
    );
  }

  const brandControls = (
    <div className="min-w-0 space-y-3">
      <BrandToggle mode={effectiveMode} hasTerms={hasTerms} siteId={site.id} />
      <details className="group rounded-xl border border-border bg-card px-3 sm:px-4">
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 rounded-sm text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 py-2">
            <span className="font-medium">Termes de marque</span>
            <span className="text-muted-foreground"> · {hasTerms ? `${brandTerms.length} enregistré${brandTerms.length > 1 ? "s" : ""}` : "votre nom, à ajouter"}</span>
          </span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="pt-1 pb-3">
          <BrandTermsSection siteId={site.id} initial={brandDto ?? undefined} hideHeading />
        </div>
      </details>
    </div>
  );
  const brandNote = brandNoteText(effectiveMode);
  // Les onglets « À traiter » attendent toujours un filtre (« all » = aucune restriction).
  const actionBrand: BrandFilter = brand ?? { mode: "all", terms: brandTerms };

  if (brand && !overview.hasData) {
    return (
      <PageShell size="wide">
        {header}
        {periodLine}
        {brandControls}
        {banner}
        {impressionNotice}
        <Notice icon={Search} title={brand.mode === "brand" ? "Aucune requête de marque sur cette période" : "Aucune requête hors marque sur cette période"}>
          {brand.mode === "brand"
            ? "Aucune recherche de cette période ne contient vos termes de marque. Vérifiez la liste des termes, ou choisissez « Tout » pour revoir l'ensemble des requêtes."
            : "Toutes les recherches de cette période contiennent vos termes de marque. Choisissez « Tout » pour revoir l'ensemble des requêtes."}
        </Notice>
      </PageShell>
    );
  }

  return (
    <PageShell size="wide">
      {heading(
        <a href="#a-traiter" className={buttonVariants()}>
          Voir quoi améliorer
        </a>,
      )}
      {periodLine}
      {brandControls}
      {brandNote ? (
        <p role="note" className="-mt-3 text-xs text-muted-foreground">
          {brandNote}
        </p>
      ) : null}
      <ScopeNote scopeRestricted={overview.scopeRestricted} className="-mt-3" />
      {banner}
      {impressionNotice}

      <Kpis overview={overview} period={period} brandShare={brandShare} hasTerms={hasTerms} />

      <Panel title="Tendance" description="Un indicateur à la fois, jour par jour.">
        <div className={CHART_CARD}>
          <MetricTrend series={overview.series} comparing={comparing} />
        </div>
      </Panel>

      <Panel
        id="a-traiter"
        title="À traiter"
        description="Les pistes les plus rentables. Choisissez-en une, puis « Optimiser cette page » sur la ligne qui vous intéresse."
      >
        <ActionTabs active={actionTab}>
          <Suspense key={`action-${actionTab}-${period.key}-${effectiveMode}`} fallback={<SectionSkeleton className="h-96" />}>
            {actionTab === "portee" ? (
              <StrikingSection siteId={site.id} period={period} brand={actionBrand} />
            ) : actionTab === "cannibalisation" ? (
              <CannibalSection siteId={site.id} period={period} brand={actionBrand} />
            ) : (
              <DeclineSection siteId={site.id} brand={actionBrand} />
            )}
          </Suspense>
        </ActionTabs>
      </Panel>

      <Panel title="Détail" description="Triez, cherchez et exportez : les chiffres sont ceux de la période affichée.">
        <DimensionTabs active={onglet}>
          <Suspense key={`${onglet}-${period.key}-${comparing}-${effectiveMode}`} fallback={<SectionSkeleton className="h-96" />}>
            <DimensionSection siteId={site.id} period={period} onglet={onglet} brand={brand} brandTerms={brandTerms} />
          </Suspense>
        </DimensionTabs>
      </Panel>

      <Panel
        title="CTR par position"
        description="Plus une page est haute dans Google, plus elle est cliquée : la 1re position capte en général le plus de clics, puis le taux chute vite. Une colonne anormalement basse signale un titre ou un extrait à améliorer."
      >
        <div className={CHART_CARD}>
          <Suspense key={`ctr-${period.key}-${effectiveMode}`} fallback={<SectionSkeleton className="h-56" />}>
            <CtrSection siteId={site.id} period={period} brand={brand} />
          </Suspense>
        </div>
      </Panel>

      <Panel title="Hausses et baisses" description="Variation des clics entre la période précédente et la période affichée.">
        {comparing ? (
          <Suspense key={`movers-${period.key}-${effectiveMode}`} fallback={<SectionSkeleton className="h-64" />}>
            <MoversSection siteId={site.id} period={period} brand={brand} />
          </Suspense>
        ) : (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {period.key === "all"
              ? "Pas de comparaison possible sur tout l'historique : choisissez une période plus courte."
              : "Activez « Comparer à la période précédente » pour voir les plus fortes hausses et baisses."}
          </p>
        )}
      </Panel>
    </PageShell>
  );
}
