import { OctagonAlert } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { CtrByPosition } from "@/components/seo/search-console/ctr-by-position";
import { DimensionTable } from "@/components/seo/search-console/dimension-tables";
import { ongletDimension, type Onglet } from "@/components/seo/search-console/logic";
import { Movers } from "@/components/seo/search-console/movers";
import { getGscCtrByPosition, getGscDimension, getGscMovers, getGscPageBrandClicks } from "@/lib/seo/gsc-queries";
import type { BrandFilter } from "@/lib/seo/gsc-brand";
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
export async function DimensionSection({
  siteId,
  period,
  onglet,
  brand,
  brandTerms = [],
}: {
  siteId: string;
  period: ResolvedPeriod;
  onglet: Onglet;
  /** Filtre de marque (mode « Tout » ou absent : lecture inchangée). */
  brand?: BrandFilter | null;
  /** Termes enregistrés (colonnes « Marque » et « Part marque » ; vide : masquées). */
  brandTerms?: readonly string[];
}) {
  const dimension = ongletDimension(onglet);
  return guarded("dimension", async () => {
    const result = await getGscDimension(siteId, period, dimension, { brand });
    let pageBrandClicks: Record<string, number> | undefined;
    // Mode filtré : les clics de la page sont déjà ceux de marque (ou hors marque), la part n'aurait plus de sens.
    if (dimension === "page" && brandTerms.length > 0 && !brand) {
      const map = await getGscPageBrandClicks(
        siteId,
        period,
        brandTerms,
        result.rows.map((r) => r.key),
      );
      pageBrandClicks = Object.fromEntries(map);
    }
    return <DimensionTable dimension={dimension} result={result} compare={period.previous !== null} brandTerms={brandTerms} pageBrandClicks={pageBrandClicks} />;
  });
}

export async function CtrSection({ siteId, period, brand }: { siteId: string; period: ResolvedPeriod; brand?: BrandFilter | null }) {
  return guarded("ctr", async () => <CtrByPosition points={await getGscCtrByPosition(siteId, period, { brand })} />);
}

/** Hausses et baisses : à n'afficher que si la comparaison est active. */
export async function MoversSection({ siteId, period, brand }: { siteId: string; period: ResolvedPeriod; brand?: BrandFilter | null }) {
  return guarded("hausses-baisses", async () => {
    const [queries, pages] = await Promise.all([getGscMovers(siteId, period, "query", { brand }), getGscMovers(siteId, period, "page", { brand })]);
    return <Movers queries={queries} pages={pages} />;
  });
}
