import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Archive, Hourglass, KeyRound, SearchX } from "lucide-react";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";
import { BingCrawlTrend, BingIssuesTable, BingStatsTable, BingSyncButton, BingTrafficTrend } from "@/components/seo/bing/bing-client";
import { BingAdviceList, BingPeriodLinks, Panel } from "@/components/seo/bing/bing-server";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { formatCount, formatPercent } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { PageShell } from "@/components/ui/page-shell";
import { prisma } from "@/lib/db";
import { parseBingPeriod, relativeChange } from "@/lib/seo/bing/logic";
import { getBingSiteView } from "@/lib/seo/bing/read";
import { formatRangeFr } from "@/lib/seo/period";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Bing Webmaster" };
export const dynamic = "force-dynamic";

const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Abidjan" });

const CARD = "min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4";

export default async function SeoBingPage({ params, searchParams }: PageProps<"/seo/[siteId]/bing">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const exists = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!exists) notFound();
  const days = parseBingPeriod(search.jours);
  const v = await getBingSiteView(siteId, days);
  const basePath = `/seo/${encodeURIComponent(siteId)}/bing`;
  const { state } = v;

  const lastLine = state.lastSuccessAt ? `Dernière collecte : ${fmtDateTime(state.lastSuccessAt)}${state.siteUrl ? ` · site Bing : ${state.siteUrl}` : ""}` : null;
  const header = (
    <SectionHeader
      title="Bing Webmaster"
      description={`Comment ${v.domain} apparaît sur Bing, le moteur de Microsoft (utilisé aussi par Copilot) : visites, pages connues et points à corriger. Les chiffres se mettent à jour seuls chaque jour.`}
      actions={v.configured && !v.archived ? <BingSyncButton siteId={siteId} /> : undefined}
    />
  );
  const errorBanner =
    state.status === "error" && state.error ? (
      <Alert variant="error" title="La dernière collecte a échoué">
        {readableMessage("bing", null, state.error)}
      </Alert>
    ) : null;
  const shell = (children: React.ReactNode) => (
    <PageShell size="wide">
      {header}
      {lastLine ? <p className="-mt-3 text-xs text-muted-foreground">{lastLine}</p> : null}
      {errorBanner}
      {children}
    </PageShell>
  );

  const optimisation = (
    <Panel title="Optimisation pour Bing" description="Ce qui freine votre visibilité sur Bing (et Copilot), du plus urgent au simple conseil. Recalculé à chaque collecte.">
      <BingAdviceList advice={v.advice} />
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="font-medium">IndexNow</p>
          <p className="text-xs text-muted-foreground">Un signal envoyé à Bing dès qu&apos;une page change, pour qu&apos;il la relise vite.</p>
          <p className="text-muted-foreground">{v.indexNowConfigured ? "Activé : Bing est prévenu des pages publiées." : "Non activé."}</p>
          <Link href={`/seo/${encodeURIComponent(siteId)}/robots`} className={cn(buttonVariants({ variant: "link", size: "sm" }), "h-auto px-0")}>
            {v.indexNowConfigured ? "Envoyer des pages" : "Configurer"}
          </Link>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="font-medium">Sitemaps connus de Bing</p>
          {v.feeds.length === 0 ? (
            <p className="text-muted-foreground">Aucun.</p>
          ) : (
            <ul className="space-y-1 text-muted-foreground">
              {v.feeds.slice(0, 5).map((f) => (
                <li key={f.url} className="break-all">
                  {f.url.replace(/^https?:\/\/(www\.)?/, "")} · {f.status || "statut inconnu"}
                  {f.urlCount ? ` · ${formatCount(f.urlCount)} URL` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="font-medium">Soumission d&apos;URL à Bing</p>
          <p className="text-muted-foreground">
            {v.quota.daily !== null ? `${formatCount(v.quota.daily)} URL encore ${v.quota.daily > 1 ? "soumettables" : "soumettable"} aujourd'hui${v.quota.monthly !== null ? `, ${formatCount(v.quota.monthly)} ce mois-ci` : ""}.` : "Quota inconnu."}
          </p>
        </div>
      </div>
    </Panel>
  );

  if (!v.configured) {
    return shell(
      <EmptyState
        icon={KeyRound}
        title="Bing Webmaster Tools n'est pas encore relié"
        description={
          <>
            Dans Bing Webmaster Tools, ouvrez <strong>Paramètres → Accès API → Clé API</strong> et générez la clé, puis transmettez-la à la personne qui administre le tableau de bord. Une seule clé
            suffit pour tous les sites du compte.
          </>
        }
        action={
          <a href="https://www.bing.com/webmasters" target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
            Ouvrir Bing Webmaster Tools
          </a>
        }
      />,
    );
  }
  if (v.archived && !v.period) {
    return shell(<EmptyState icon={Archive} title="Site archivé : aucune donnée Bing" description="Ce site est archivé : plus aucune collecte n'est faite." />);
  }
  if (state.status === "no-site") {
    return shell(
      <EmptyState
        icon={SearchX}
        title="Ce site n'est pas dans le compte Bing Webmaster Tools de la clé"
        description={
          <>
            Aucun site Bing ne correspond à {v.domain}. Ajoutez-le (ou importez-le depuis Search Console) dans Bing Webmaster Tools avec le compte qui a créé la clé, puis relancez la collecte.
            {state.visibleSites.length > 0 ? <> Sites visibles avec la clé : {state.visibleSites.join(", ")}.</> : null}
          </>
        }
        action={<BingSyncButton siteId={siteId} label="Revérifier" />}
      />,
    );
  }
  if (!v.period && v.crawlSeries.length === 0) {
    // Site relié mais encore sans chiffres : c'est là que sitemap et IndexNow aident le plus, on garde les conseils.
    const showAdvice = state.status === "ok" || state.lastSuccessAt !== null;
    return shell(
      <>
        <EmptyState
          icon={Hourglass}
          title={
            state.status === "running"
              ? "La première collecte est en cours…"
              : state.status === "ok"
                ? "Bing n'a encore aucune statistique pour ce site"
                : state.status === "error"
                  ? "Aucune donnée Bing pour l'instant"
                  : "La première collecte est prévue"
          }
          description={
            state.status === "ok"
              ? "Le site est bien relié, mais Bing ne donne encore ni trafic ni exploration : c'est normal juste après l'ajout d'un site (comptez quelques jours). En attendant, les conseils ci-dessous aident Bing à découvrir le site plus vite."
              : state.status === "error"
                ? "Corrigez le problème indiqué ci-dessus : la collecte est retentée toutes les heures, ou tout de suite avec « Mettre à jour depuis Bing »."
                : "Elle se fait automatiquement dans l'heure, ou tout de suite avec « Mettre à jour depuis Bing »."
          }
        />
        {showAdvice ? optimisation : null}
      </>,
    );
  }

  const comparing = v.previousSeries.length > 0;
  const crawl = v.crawlLatest;
  const ctr = v.totals.ctr;
  const prevCtr = v.previousTotals.ctr;

  return shell(
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <BingPeriodLinks basePath={basePath} days={days} />
        {v.period ? (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{formatRangeFr(v.period.current)}</span>
            {comparing ? <> · comparé à {formatRangeFr(v.period.previous)}</> : null}
          </p>
        ) : null}
      </div>

      <section aria-label="Indicateurs clés" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard label="Clics Bing" help="Visites venues d'un clic dans les résultats de Bing." value={formatCount(v.totals.clicks, { compact: true })} change={comparing ? relativeChange(v.totals.clicks, v.previousTotals.clicks) : null} sparkline={v.series.map((d) => d.clicks)} />
        <KpiCard label="Impressions" help="Nombre de fois où une page du site est apparue dans les résultats de Bing." value={formatCount(v.totals.impressions, { compact: true })} change={comparing ? relativeChange(v.totals.impressions, v.previousTotals.impressions) : null} sparkline={v.series.map((d) => d.impressions)} />
        <KpiCard
          label="CTR"
          help="Part des impressions qui ont donné un clic."
          value={formatPercent(ctr, 1)}
          {...(comparing && ctr !== null && prevCtr !== null ? { change: (ctr - prevCtr) * 100, deltaMode: "absolute" as const, deltaAbsolute: (ctr - prevCtr) * 100, deltaUnit: " pt" } : {})}
        />
        <KpiCard label="Pages indexées" help="Pages du site présentes dans l'index de Bing (dernier relevé)." value={formatCount(crawl?.inIndex ?? null)} sparkline={v.crawlSeries.slice(-60).map((d) => d.inIndex)} hint={crawl ? `Relevé du ${crawl.date.split("-").reverse().join("/")}` : undefined} />
        <KpiCard
          label="Bing / Google"
          help="Clics Bing rapportés aux clics Google (Search Console) sur la même période."
          value={v.google && v.google.clicks > 0 ? formatPercent(v.totals.clicks / v.google.clicks, 1) : "—"}
          hint={v.google ? `${formatCount(v.totals.clicks)} ${v.totals.clicks > 1 ? "clics" : "clic"} Bing pour ${formatCount(v.google.clicks)} Google` : "Search Console non reliée ou sans donnée"}
        />
      </section>

      {optimisation}

      {v.period ? (
        <Panel title="Tendance" description="Clics, impressions et CTR (part des affichages suivis d'un clic) jour par jour.">
          <div className={CARD}>
            <BingTrafficTrend series={v.series} previous={v.previousSeries} />
          </div>
        </Panel>
      ) : null}

      <Panel title="Exploration et index" description="Comment le robot de Bing visite le site depuis 6 mois, et combien de pages il garde en mémoire (l'index).">
        <div className={CARD}>
        <BingCrawlTrend days={v.crawlSeries} />
        {crawl ? (
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {[
              ["Liens entrants", crawl.inLinks],
              ["Erreurs serveur (5xx)", crawl.code5xx],
              ["Introuvables (4xx)", crawl.code4xx],
              ["Bloquées par robots.txt", crawl.blockedByRobotsTxt],
              ["Redirections (301/302)", crawl.code301 + crawl.code302],
              ["Échecs DNS", crawl.dnsFailures],
              ["Délais dépassés", crawl.connectionTimeout],
              ["Logiciel malveillant", crawl.containsMalware],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-lg border border-border px-3 py-2">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums">{formatCount(value as number)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <p className="text-xs text-muted-foreground">Chiffres du dernier jour relevé par Bing.</p>
        </div>
      </Panel>

      <Panel title="Adresses en erreur" description="Pages pour lesquelles Bing signale un problème. Corrigez d'abord celles qui reçoivent le plus de liens.">
        <BingIssuesTable rows={v.issues} domain={v.domain} />
      </Panel>

      {v.period ? (
        <>
          <Panel title="Requêtes" description="Recherches Bing qui ont affiché le site sur la période (Bing livre ces chiffres par semaine).">
            <BingStatsTable rows={v.queries} kind="queries" domain={v.domain} />
          </Panel>
          <Panel title="Pages" description="Pages du site affichées dans Bing sur la période.">
            <BingStatsTable rows={v.pages} kind="pages" domain={v.domain} />
          </Panel>
        </>
      ) : null}
    </>,
  );
}
