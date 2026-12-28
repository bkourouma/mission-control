import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { BingSitesTable } from "@/components/seo/bing/bing-client";
import { BingPeriodLinks, Panel } from "@/components/seo/bing/bing-server";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { formatCount, formatPercent } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { PageShell } from "@/components/ui/page-shell";
import { parseBingPeriod } from "@/lib/seo/bing/logic";
import { getBingAllSites } from "@/lib/seo/bing/read";

export const metadata: Metadata = { title: "Bing · tous les sites" };
export const dynamic = "force-dynamic";

/** Suivi Bing Webmaster Tools de tous les sites sur un seul tableau. */
export default async function SeoBingAllPage({ searchParams }: PageProps<"/seo/bing">) {
  const days = parseBingPeriod((await searchParams).jours);
  const { configured, sites } = await getBingAllSites(days);
  const clicks = sites.reduce((a, s) => a + s.totals.clicks, 0);
  const impressions = sites.reduce((a, s) => a + s.totals.impressions, 0);
  const indexed = sites.reduce((a, s) => a + (s.inIndex ?? 0), 0);
  const google = sites.reduce((a, s) => a + (s.googleClicks ?? 0), 0);
  const toFix = sites.reduce((a, s) => a + s.urgent + s.important, 0);
  const missing = sites.filter((s) => s.state.status === "no-site" || s.state.status === "error");

  return (
    <PageShell size="wide">
      <SectionHeader title="Bing · tous les sites" description="Vos sites sur Bing, le moteur de Microsoft : visites, pages connues et points à corriger. Cliquez sur un site pour voir quoi corriger." />
      {!configured ? (
        <EmptyState
          icon={KeyRound}
          title="Bing Webmaster Tools n'est pas encore relié"
          description={
            <>
              Dans Bing Webmaster Tools, ouvrez <strong>Paramètres → Accès API → Clé API</strong> et générez la clé, puis transmettez-la à la personne qui administre le tableau de bord.
            </>
          }
          action={
            <a href="https://www.bing.com/webmasters" target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
              Ouvrir Bing Webmaster Tools
            </a>
          }
        />
      ) : (
        <>
          <BingPeriodLinks basePath="/seo/bing" days={days} />
          <section aria-label="Totaux" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Clics Bing" value={formatCount(clicks, { compact: true })} help={sites.length > 1 ? `Total des ${sites.length} sites sur ${days} jours.` : `Total de votre site sur ${days} jours.`} />
            <KpiCard label="Impressions" value={formatCount(impressions, { compact: true })} help="Nombre de fois où une page de vos sites est apparue dans les résultats de Bing." />
            <KpiCard label="Pages indexées" value={formatCount(indexed)} help="Somme des pages présentes dans l'index Bing (dernier relevé de chaque site)." />
            <KpiCard label="Bing / Google" help="Clics Bing rapportés aux clics Google sur la même période." value={google > 0 ? formatPercent(clicks / google, 1) : "—"} hint={toFix > 0 ? `${toFix} point${toFix > 1 ? "s" : ""} à corriger` : "Aucun point urgent ou important"} />
          </section>
          {missing.length > 0 ? (
            <Alert variant="warning" role="status">
              {missing.map((s) => s.name).join(", ")} : {missing.length > 1 ? "collectes impossibles" : "collecte impossible"} (site absent du compte Bing ou erreur). {missing.length > 1 ? "Ouvrez chaque site" : "Ouvrez le site"} pour le détail.
            </Alert>
          ) : null}
          <Panel title="Sites" description="Variations comparées à la période précédente de même durée.">
            <BingSitesTable rows={sites} />
          </Panel>
        </>
      )}
    </PageShell>
  );
}
