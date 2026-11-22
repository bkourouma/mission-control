import { OctagonAlert } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { CtrByPosition } from "@/components/seo/search-console/ctr-by-position";
import { DimensionTable } from "@/components/seo/search-console/dimension-tables";
import { ongletDimension, type Onglet } from "@/components/seo/search-console/logic";
import { Movers } from "@/components/seo/search-console/movers";
import { getGscCtrByPosition, getGscDimension, getGscMovers } from "@/lib/seo/gsc-queries";
import type { ResolvedPeriod } from "@/lib/seo/types";

/**
 * Sections lourdes de la page : chacune est un composant serveur asynchrone qui fait sa propre lecture,
 * à poser dans sa propre frontière <Suspense> pour que le haut de page s'affiche sans les attendre.
 * Chacune est aussi sa propre frontière d'erreur : une lecture qui échoue remplace seulement la section par un encart.
 */

/** Encart affiché à la place d'une section dont la lecture a échoué. */
function SectionError() {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-urgent/40 bg-urgent/10 px-3 py-2.5 text-sm">
      <OctagonAlert className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
      <p className="min-w-0 text-pretty">
        <span className="font-medium">Impossible de charger cette section</span>
        <span className="text-muted-foreground">
          . Rechargez la page (F5) dans un instant ; si le problème continue, consultez les journaux du serveur.
        </span>
      </p>
    </div>
  );
}

/**
 * Exécute la lecture et rend son résultat, ou l'encart d'erreur. Journalise seulement le nom de la section et de
 * l'erreur (jamais le message, qui pourrait contenir une requête SQL ou une donnée). Les erreurs de contrôle de flux
 * de Next (redirect, notFound, rendu dynamique) sont relancées telles quelles.
 */
async function guarded(section: string, read: () => Promise<React.ReactNode>): Promise<React.ReactNode> {
  try {
    return await read();
  } catch (err) {
    unstable_rethrow(err);
    console.error(`[seo/search-console] section « ${section} » : lecture impossible (${err instanceof Error ? err.name : "erreur inconnue"}).`);
    return <SectionError />;
  }
}

/** Tableau de l'onglet actif (seule dimension lue). */
export async function DimensionSection({ siteId, period, onglet }: { siteId: string; period: ResolvedPeriod; onglet: Onglet }) {
  const dimension = ongletDimension(onglet);
  return guarded("dimension", async () => {
    const result = await getGscDimension(siteId, period, dimension);
    return <DimensionTable dimension={dimension} result={result} compare={period.previous !== null} />;
  });
}

export async function CtrSection({ siteId, period }: { siteId: string; period: ResolvedPeriod }) {
  return guarded("ctr", async () => <CtrByPosition points={await getGscCtrByPosition(siteId, period)} />);
}

/** Hausses et baisses : à n'afficher que si la comparaison est active. */
export async function MoversSection({ siteId, period }: { siteId: string; period: ResolvedPeriod }) {
  return guarded("hausses-baisses", async () => {
    const [queries, pages] = await Promise.all([getGscMovers(siteId, period, "query"), getGscMovers(siteId, period, "page")]);
    return <Movers queries={queries} pages={pages} />;
  });
}
