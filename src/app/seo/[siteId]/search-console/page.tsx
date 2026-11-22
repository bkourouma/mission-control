import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Archive, CalendarX, Hourglass, Search, type LucideIcon } from "lucide-react";
import { DimensionTabs } from "@/components/seo/search-console/dimension-tables";
import { ONGLET_PARAM, kpiChange, parseOnglet, screenState, sparkValues } from "@/components/seo/search-console/logic";
import { MetricTrend } from "@/components/seo/search-console/metric-trend";
import { SyncBanner } from "@/components/seo/search-console/sync-banner";
import { formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { PeriodPicker } from "@/components/seo/ui/period-picker";
import { ScopeNote } from "@/components/seo/ui/scope-note";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { prisma } from "@/lib/db";
import { getGscBounds, getGscOverview, getGscSyncState } from "@/lib/seo/gsc-queries";
import type { GscMetricKey, GscOverview } from "@/lib/seo/gsc-queries-types";
import { GSC_LAG_DAYS, formatRangeFr, parsePeriodParams, resolvePeriod, todayIso } from "@/lib/seo/period";
import type { ResolvedPeriod } from "@/lib/seo/types";
import { cn } from "@/lib/utils";
import { CtrSection, DimensionSection, MoversSection } from "./sections";

export const metadata: Metadata = { title: "Search Console" };
// Les données changent à chaque collecte : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

function Notice({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <h2 className="text-sm font-medium">{title}</h2>
      {children ? <div className="flex max-w-md flex-col items-center gap-3 text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}

function Panel({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <SectionHeader as="h2" title={title} description={description} />
      {children}
    </section>
  );
}

/** Squelettes de hauteur voisine des sections, affichés pendant leur lecture. */
function SectionSkeleton({ className }: { className: string }) {
  return <Skeleton className={cn("w-full rounded-lg", className)} aria-busy="true" />;
}

function Kpis({ overview, period }: { overview: GscOverview; period: ResolvedPeriod }) {
  const comparing = period.previous !== null;
  const spark = (m: GscMetricKey) => ({
    sparkline: sparkValues(overview.series[m].points, m),
    previousSparkline: comparing ? sparkValues(overview.series[m].previous, m) : undefined,
  });
  const t = overview.totals;
  const posChange = kpiChange(t.position, comparing);
  return (
    <section aria-label="Indicateurs clés" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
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

  const header = (
    <div className="min-w-0 space-y-3">
      <SectionHeader title="Search Console" description={`Ce que Google affiche pour ${site.domain} : clics, impressions, CTR et position.`} />
      {hasProperty && <PeriodPicker />}
    </div>
  );

  if (!hasProperty) {
    return (
      <div className="min-w-0 space-y-6 p-4 md:p-6">
        {header}
        <Notice icon={Search} title="Aucune propriété Search Console n'est reliée à ce site">
          <p>Indiquez la propriété Search Console de ce site (un domaine ou une adresse avec préfixe) pour recevoir ses clics, ses impressions et ses positions.</p>
          <Link href={`/seo/${site.id}/parametres`} className={cn(buttonVariants({ variant: "default", size: "default" }))}>
            Configurer dans les paramètres
          </Link>
        </Notice>
      </div>
    );
  }

  const nowIso = new Date().toISOString();
  const [bounds, syncState] = await Promise.all([getGscBounds(site.id), getGscSyncState(site.id)]);
  const period = resolvePeriod({
    ...state,
    today: todayIso(new Date(), "America/Los_Angeles"),
    lagDays: GSC_LAG_DAYS,
    earliest: bounds.earliest ?? undefined,
  });

  const banner = <SyncBanner siteId={site.id} state={syncState} archived={archived} nowIso={nowIso} />;
  const hasAnyData = bounds.latest !== null;

  if (!hasAnyData) {
    return (
      <div className="min-w-0 space-y-6 p-4 md:p-6">
        {header}
        {banner}
        {archived ? (
          <Notice icon={Archive} title="Site archivé : aucune donnée Search Console">
            <p>Ce site est archivé : aucune donnée n&apos;a été collectée et il n&apos;y aura plus de mise à jour.</p>
          </Notice>
        ) : (
          <Notice icon={Hourglass} title={syncState.running ? "La première collecte est en cours…" : "La première collecte est prévue"}>
            <p>
              Les chiffres apparaîtront ici dès que Google aura livré les premières données. La collecte reprend jusqu&apos;à 16 mois d&apos;historique ; elle peut prendre quelques minutes.
            </p>
          </Notice>
        )}
      </div>
    );
  }

  const comparing = period.previous !== null;
  // Lecture légère (GscDay) : le haut de page. Les lectures lourdes se font dans les sections, sous <Suspense>.
  const overview = await getGscOverview(site.id, period);

  const view = screenState({ gscProperty: site.gscProperty, hasAnyData, periodHasData: overview.hasData });

  const periodLine = (
    <p className="text-sm text-muted-foreground">
      <span className="font-medium text-foreground">{formatRangeFr(period.current)}</span> ({period.days} {period.days > 1 ? "jours" : "jour"})
      {period.previous ? <> · comparé à {formatRangeFr(period.previous)}</> : period.key === "all" ? " · pas de comparaison pour tout l'historique" : " · sans comparaison"}
    </p>
  );

  if (view === "empty-period") {
    return (
      <div className="min-w-0 space-y-6 p-4 md:p-6">
        {header}
        {periodLine}
        {banner}
        <Notice icon={CalendarX} title="Aucune donnée sur cette période">
          <p>
            Les données stockées vont du {formatRangeFr({ from: bounds.earliest ?? bounds.latest!, to: bounds.latest! })}. Choisissez une période qui les recoupe, par exemple « Tout ».
          </p>
        </Notice>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      {header}
      {periodLine}
      <ScopeNote scopeRestricted={overview.scopeRestricted} className="-mt-3" />
      {banner}

      <Kpis overview={overview} period={period} />

      <Panel title="Tendance" description="Un indicateur à la fois, jour par jour.">
        <MetricTrend series={overview.series} comparing={comparing} />
      </Panel>

      <Panel title="Détail" description="Triez, cherchez et exportez : les chiffres sont ceux de la période affichée.">
        <DimensionTabs active={onglet}>
          <Suspense key={`${onglet}-${period.key}-${comparing}`} fallback={<SectionSkeleton className="h-96" />}>
            <DimensionSection siteId={site.id} period={period} onglet={onglet} />
          </Suspense>
        </DimensionTabs>
      </Panel>

      <Panel
        title="CTR par position"
        description="Plus une page est haute dans Google, plus elle est cliquée : la 1re position capte en général le plus de clics, puis le taux chute vite. Une colonne anormalement basse signale un titre ou un extrait à améliorer."
      >
        <Suspense fallback={<SectionSkeleton className="h-56" />}>
          <CtrSection siteId={site.id} period={period} />
        </Suspense>
      </Panel>

      <Panel title="Hausses et baisses" description="Variation des clics entre la période précédente et la période affichée.">
        {comparing ? (
          <Suspense fallback={<SectionSkeleton className="h-64" />}>
            <MoversSection siteId={site.id} period={period} />
          </Suspense>
        ) : (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {period.key === "all"
              ? "Pas de comparaison possible sur tout l'historique : choisissez une période plus courte."
              : "Activez « Comparer à la période précédente » pour voir les plus fortes hausses et baisses."}
          </p>
        )}
      </Panel>
    </div>
  );
}
