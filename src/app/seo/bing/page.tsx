import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { BingSitesTable } from "@/components/seo/bing/bing-client";
import { BingPeriodLinks, Panel } from "@/components/seo/bing/bing-server";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { formatCount, formatPercent } from "@/components/seo/ui/format";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { SectionHeader } from "@/components/seo/ui/section-header";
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
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader title="Bing · tous les sites" description="Clics, impressions, pages indexées et points à corriger sur Bing, site par site. Cliquez sur un site pour le détail et les conseils d'optimisation." />
      {!configured ? (
        <EmptyState
          icon={KeyRound}
          title="La clé d'API Bing Webmaster Tools n'est pas configurée"
          description={
            <>
              Dans Bing Webmaster Tools, ouvrez <strong>Paramètres → Accès API → Clé API</strong>, puis ajoutez <code>BING_WEBMASTER_API_KEY=…</code> au fichier <code>.env</code> du serveur et redémarrez
              l&apos;application.
            </>
          }
        />
      ) : (
        <>
          <BingPeriodLinks basePath="/seo/bing" days={days} />
          <section aria-label="Totaux" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Clics Bing" value={formatCount(clicks, { compact: true })} help={`Total des ${sites.length} sites sur ${days} jours.`} />
            <KpiCard label="Impressions" value={formatCount(impressions, { compact: true })} />
            <KpiCard label="Pages indexées" value={formatCount(indexed)} help="Somme des pages présentes dans l'index Bing (dernier relevé de chaque site)." />
            <KpiCard label="Bing / Google" value={google > 0 ? formatPercent(clicks / google, 1) : "—"} hint={toFix > 0 ? `${toFix} point(s) à corriger` : "Aucun point urgent ou important"} />
          </section>
          {missing.length > 0 ? (
            <p role="note" className="rounded-lg border border-urgent/40 bg-urgent/5 px-3 py-2 text-sm">
              {missing.map((s) => s.name).join(", ")} : {missing.length > 1 ? "collectes impossibles" : "collecte impossible"} (site absent du compte Bing ou erreur) — ouvrez le site pour le détail.
            </p>
          ) : null}
          <Panel title="Sites" description="Variations comparées à la période précédente de même durée.">
            <BingSitesTable rows={sites} />
          </Panel>
        </>
      )}
    </div>
  );
}
