import { Movers } from "@/components/seo/search-console/movers";
import { loadAgentBlock, type AgentBlock, type OverviewLinks } from "@/lib/seo/dashboard-overview";
import { loadVisibilityBlocks } from "@/lib/seo/dashboard";
import type { VisibilityBlock } from "@/lib/seo/dashboard-types";
import { getGscDimension, getGscMovers } from "@/lib/seo/gsc-queries";
import type { GscDimensionResult, GscMovers } from "@/lib/seo/gsc-queries-types";
import { loadTrafficReport } from "@/lib/seo/traffic";
import type { TrafficReport } from "@/lib/seo/traffic-types";
import type { ResolvedPeriod } from "@/lib/seo/types";
import { OverviewAgent } from "./overview-agent";
import { SessionsKpiCard } from "./overview-kpis";
import { OverviewNotice } from "./overview-panel";
import { OverviewPositions } from "./overview-positions";
import { OverviewTopList } from "./overview-top-list";

/**
 * Sections lourdes de la vue d'ensemble : chacune est un composant serveur asynchrone qui fait sa propre lecture,
 * à poser dans sa propre frontière <Suspense>. Toute lecture non essentielle est rattrapée : une source en échec
 * donne un message en français, jamais une page cassée.
 */

/** Carte « Sessions organiques » : GA4 est lu en base (rapide) mais agrège toutes les pages, donc hors du haut de page. */
export async function SessionsKpiSection({ siteId, period, settingsHref }: { siteId: string; period: ResolvedPeriod; settingsHref: string }) {
  let report: TrafficReport | null = null;
  try {
    // Une seule ligne de tableau suffit : seuls les indicateurs et les courbes servent ici.
    report = await loadTrafficReport(siteId, period, { maxRows: 1 });
  } catch (error) {
    console.error("[seo] vue d'ensemble : lecture GA4 impossible", error);
  }
  return <SessionsKpiCard report={report} settingsHref={settingsHref} compare={period.previous !== null} />;
}

/** Les 10 premières pages ou requêtes de la période. */
export async function TopSection({ siteId, period, dimension }: { siteId: string; period: ResolvedPeriod; dimension: "page" | "query" }) {
  let result: GscDimensionResult | null = null;
  try {
    result = await getGscDimension(siteId, period, dimension, { limit: 10 });
  } catch (error) {
    console.error("[seo] vue d'ensemble : lecture du détail Search Console impossible", error);
  }
  if (!result) {
    return <OverviewNotice title="Ce détail n'a pas pu être chargé">Le reste de la page n&apos;est pas concerné. Rechargez la page dans un instant.</OverviewNotice>;
  }
  return (
    <OverviewTopList
      result={result}
      compare={period.previous !== null}
      emptyLabel={dimension === "page" ? "Aucune page n'a reçu d'impression sur cette période." : "Aucune requête n'a affiché le site sur cette période."}
    />
  );
}

/** Hausses et baisses : à n'afficher que si la comparaison est active. */
export async function MoversSection({ siteId, period }: { siteId: string; period: ResolvedPeriod }) {
  let data: [GscMovers, GscMovers] | null = null;
  try {
    data = await Promise.all([getGscMovers(siteId, period, "query"), getGscMovers(siteId, period, "page")]);
  } catch (error) {
    console.error("[seo] vue d'ensemble : lecture des hausses et baisses impossible", error);
  }
  if (!data) return <OverviewNotice title="Les hausses et baisses n'ont pas pu être chargées">Le reste de la page n&apos;est pas concerné.</OverviewNotice>;
  return <Movers queries={data[0]} pages={data[1]} />;
}

/** Bloc « Positions » : résumé SerpCheck du site (rattaché par son UUID Umami). */
export async function PositionsSection({ umamiWebsiteId, links, nowIso }: { umamiWebsiteId: string | null; links: OverviewLinks; nowIso: string }) {
  let block: VisibilityBlock | null;
  if (!umamiWebsiteId) {
    block = { state: "NO_UMAMI" };
  } else {
    try {
      block = (await loadVisibilityBlocks([umamiWebsiteId], new Date(nowIso))).get(umamiWebsiteId) ?? { state: "NO_KEYWORDS" };
    } catch (error) {
      console.error("[seo] vue d'ensemble : lecture des positions impossible", error);
      block = null;
    }
  }
  return <OverviewPositions block={block} links={links} nowIso={nowIso} />;
}

/** Bloc « Agent SEO » : dernier rapport terminé et analyse en cours. */
export async function AgentSection({ umamiWebsiteId, links }: { umamiWebsiteId: string | null; links: OverviewLinks }) {
  let block: AgentBlock | null = null;
  try {
    block = await loadAgentBlock(umamiWebsiteId);
  } catch (error) {
    console.error("[seo] vue d'ensemble : lecture du dernier rapport impossible", error);
  }
  return <OverviewAgent block={block} links={links} />;
}
