import { CtrByPosition } from "@/components/seo/search-console/ctr-by-position";
import { DimensionTable } from "@/components/seo/search-console/dimension-tables";
import { ongletDimension, type Onglet } from "@/components/seo/search-console/logic";
import { Movers } from "@/components/seo/search-console/movers";
import { getGscCtrByPosition, getGscDimension, getGscMovers } from "@/lib/seo/gsc-queries";
import type { ResolvedPeriod } from "@/lib/seo/types";

/**
 * Sections lourdes de la page : chacune est un composant serveur asynchrone qui fait sa propre lecture,
 * à poser dans sa propre frontière <Suspense> pour que le haut de page s'affiche sans les attendre.
 */

/** Tableau de l'onglet actif (seule dimension lue). */
export async function DimensionSection({ siteId, period, onglet }: { siteId: string; period: ResolvedPeriod; onglet: Onglet }) {
  const dimension = ongletDimension(onglet);
  const result = await getGscDimension(siteId, period, dimension);
  return <DimensionTable dimension={dimension} result={result} compare={period.previous !== null} />;
}

export async function CtrSection({ siteId, period }: { siteId: string; period: ResolvedPeriod }) {
  const points = await getGscCtrByPosition(siteId, period);
  return <CtrByPosition points={points} />;
}

/** Hausses et baisses : à n'afficher que si la comparaison est active. */
export async function MoversSection({ siteId, period }: { siteId: string; period: ResolvedPeriod }) {
  const [queries, pages] = await Promise.all([getGscMovers(siteId, period, "query"), getGscMovers(siteId, period, "page")]);
  return <Movers queries={queries} pages={pages} />;
}
