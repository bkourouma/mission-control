import { OctagonAlert } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { CannibalTable } from "@/components/seo/search-console/opportunities/cannibal-table";
import { DeclineTable } from "@/components/seo/search-console/opportunities/decline-table";
import { DECLINE_NO_DATA_TEXT } from "@/components/seo/search-console/opportunities/logic";
import { StrikingTable } from "@/components/seo/search-console/opportunities/striking-table";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { Prisma } from "@/generated/prisma/client";
import {
  STRIKING_MAX_POSITION,
  STRIKING_MIN_IMPRESSIONS,
  STRIKING_MIN_POSITION,
  STRIKING_TARGET_POSITION,
} from "@/lib/seo/actions/generators-search";
import type { BrandFilter } from "@/lib/seo/gsc-brand";
import { brandFilterSql } from "@/lib/seo/gsc-brand-sql";
import { getCannibalization, getDecliningPages, getStrikingDistance } from "@/lib/seo/gsc-opportunities-queries";
import type { ResolvedPeriod } from "@/lib/seo/types";

/**
 * Sections « À portée de main », « Cannibalisation » et « Contenus en déclin » de la page Search Console : composants serveur
 * asynchrones, chacun dans sa propre frontière <Suspense> et sa propre frontière d'erreur (même motif que `sections.tsx`).
 * Les seuils métier viennent des constantes de `generators-search.ts` et sont passés aux tableaux (composants client) en props.
 */

function SectionError() {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-urgent/40 bg-urgent/10 px-3 py-2.5 text-sm">
      <OctagonAlert className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
      <p className="min-w-0 text-pretty">
        <span className="font-medium">Impossible de charger cette section</span>
        <span className="text-muted-foreground">. Rechargez la page (F5) dans un instant ; si le problème continue, consultez les journaux du serveur.</span>
      </p>
    </div>
  );
}

/** Lecture + rendu, ou encart d'erreur ; ne journalise que le nom de la section et le type de l'erreur. */
async function guarded(section: string, read: () => Promise<React.ReactNode>): Promise<React.ReactNode> {
  try {
    return await read();
  } catch (err) {
    unstable_rethrow(err);
    console.error(`[seo/search-console] section « ${section} » : lecture impossible (${err instanceof Error ? err.name : "erreur inconnue"}).`);
    return <SectionError />;
  }
}

interface OpportunityProps {
  siteId: string;
  period: ResolvedPeriod;
  brand: BrandFilter;
}

export async function StrikingSection({ siteId, period, brand }: OpportunityProps) {
  return guarded("a-portee-de-main", async () => {
    const queryFilter = brandFilterSql(Prisma.sql`"query"`, brand, siteId, period.current);
    const { rows, curveSource } = await getStrikingDistance(siteId, period.current, { queryFilter });
    return (
      <StrikingTable
        siteId={siteId}
        rows={rows}
        curveSource={curveSource}
        thresholds={{ minPosition: STRIKING_MIN_POSITION, maxPosition: STRIKING_MAX_POSITION, minImpressions: STRIKING_MIN_IMPRESSIONS, targetPosition: STRIKING_TARGET_POSITION }}
      />
    );
  });
}

export async function CannibalSection({ siteId, period, brand }: OpportunityProps) {
  return guarded("cannibalisation", async () => {
    const queryFilter = brandFilterSql(Prisma.sql`"query"`, brand, siteId, period.current);
    const rows = await getCannibalization(siteId, period.current, { queryFilter });
    return (
      <CannibalTable siteId={siteId} rows={rows} />
    );
  });
}

/** Phrase affichée au-dessus de l'onglet « Contenus en déclin » quand un filtre de marque est actif (il ne s'y applique pas). */
export const DECLINE_BRAND_NOTE = "Ce tableau porte sur toutes les requêtes : le filtre de marque ne s'y applique pas.";

/**
 * Fenêtres fixes de 90 jours : `period` est ignoré ; le filtre de marque ne s'applique pas (le déclin se mesure par page, toutes
 * requêtes confondues), une phrase le dit quand « Marque » ou « Hors marque » est actif.
 */
export async function DeclineSection({ siteId, brand }: Pick<OpportunityProps, "siteId"> & Partial<Omit<OpportunityProps, "siteId">>) {
  const note =
    brand && brand.mode !== "all" ? (
      <p role="note" className="text-xs text-muted-foreground">
        {DECLINE_BRAND_NOTE}
      </p>
    ) : null;
  return guarded("contenus-en-declin", async () => {
    const { windows, rows } = await getDecliningPages(siteId);
    if (!windows) {
      return (
        <>
          {note}
          <EmptyState title={DECLINE_NO_DATA_TEXT} />
        </>
      );
    }
    return (
      <>
        {note}
        <DeclineTable siteId={siteId} rows={rows} windows={windows} />
      </>
    );
  });
}
