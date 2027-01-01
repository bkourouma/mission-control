"use client";

import { useMemo } from "react";
import { FeatureChips, PositionValue } from "@/components/seo/rank/cells";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { formatCount } from "@/components/seo/ui/format";
import type { SerpFeaturesView } from "@/lib/seo/rank-metrics-types";
import { SERP_FEATURES, SERP_FEATURE_LABELS, type SerpFeature } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import { CheckedLine } from "../overview/row-freshness";
import { HolderList } from "./holders";
import { FEATURE_CELL_LABELS, featureCellRank, featureCellState, holdersCsv, otherHoldersText } from "./logic";

type Row = SerpFeaturesView["matrix"][number];

/** Domaines distincts occupant au moins un élément de la ligne (hors votre site). */
const distinctHolders = (r: Row): string[] => [...new Set(Object.values(r.holders).flat())];

function featureColumn(feature: SerpFeature, competitorDomains: readonly string[]): DataColumn<Row> {
  // Sur ordinateur, les occupants ont assez de largeur pour garder le domaine et « concurrent suivi » sur une ligne.
  return {
    key: feature,
    header: SERP_FEATURE_LABELS[feature],
    hideOnMobile: true,
    accessor: (r) => featureCellRank(featureCellState(r.features, r.ownFeatures, feature)),
    csv: (r) => {
      const state = featureCellState(r.features, r.ownFeatures, feature);
      return state === "other" && r.holdersKnown ? `${FEATURE_CELL_LABELS[state]} : ${otherHoldersText(r.holders[feature] ?? [], true)}` : FEATURE_CELL_LABELS[state];
    },
    render: (r) => {
      const state = featureCellState(r.features, r.ownFeatures, feature);
      if (state === "none") return <span className="text-muted-foreground">—</span>;
      return (
        <span className={cn("inline-flex min-w-0 max-w-full items-start gap-1 text-xs", state === "owned" ? "font-medium text-ok" : "text-muted-foreground")}>
          <span aria-hidden>{state === "owned" ? "✓" : "•"}</span>
          {state === "owned" ? (
            <span className="whitespace-nowrap">Occupé par votre site</span>
          ) : r.holdersKnown ? (
            <span className="min-w-0 md:min-w-64">
              <HolderList holders={r.holders[feature] ?? []} known competitorDomains={competitorDomains} max={2} />
            </span>
          ) : (
            <span className="md:min-w-36">Présent, occupé par un autre site</span>
          )}
        </span>
      );
    },
  };
}

function buildColumns(competitorDomains: readonly string[]): DataColumn<Row>[] {
  return [
    {
      key: "query",
      header: "Mot-clé",
      accessor: (r) => r.query,
      render: (r) => {
        const domains = distinctHolders(r);
        return (
          <div className="min-w-0">
            <span className="font-medium break-words">{r.query}</span>
            {/* Téléphone : les éléments présents et leurs occupants passent sous le mot-clé (les colonnes détaillées sont masquées). */}
            <div className="mt-1 space-y-1 md:hidden">
              <FeatureChips features={r.features} own={r.ownFeatures} />
              {domains.length > 0 && (
                <p className="min-w-0 text-xs text-muted-foreground">
                  Occupants : <HolderList holders={domains} known competitorDomains={competitorDomains} max={3} />
                </p>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: "position",
      header: "Position",
      numeric: true,
      accessor: (r) => r.position,
      render: (r) => (
        <div className="flex flex-col items-end">
          <PositionValue position={r.position} note={r.positionNote} />
          <CheckedLine checkedAt={r.checkedAt} ageDays={r.ageDays} />
        </div>
      ),
    },
    { key: "volume", header: "Volume", numeric: true, hideOnMobile: true, accessor: (r) => r.volume, render: (r) => (r.volume === null ? "—" : formatCount(r.volume)) },
    ...SERP_FEATURES.map((f) => featureColumn(f, competitorDomains)),
    {
      key: "holders",
      header: "Occupants",
      title: "Domaines qui occupent les éléments (hors votre site), tous éléments confondus. Vide pour les relevés d'avant l'enregistrement des occupants.",
      hideOnMobile: true,
      sortable: false,
      accessor: (r) => holdersCsv(r),
      csv: (r) => holdersCsv(r),
      render: (r) => {
        const domains = distinctHolders(r);
        return domains.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="md:min-w-64">
            <HolderList holders={domains} known competitorDomains={competitorDomains} max={3} />
          </div>
        );
      },
    },
  ];
}

/** Matrice par mot-clé : un indicateur par élément (occupé / présent chez tel site / —). Recherche, tri, export CSV (avec les occupants). */
export function SerpMatrix({ matrix, competitorDomains }: { matrix: Row[]; competitorDomains: readonly string[] }) {
  const columns = useMemo(() => buildColumns(competitorDomains), [competitorDomains]);
  return (
    <DataTable
      columns={columns}
      stickyFirstColumn
      rows={matrix}
      getRowId={(r) => r.keywordId}
      defaultSort={{ key: "volume", direction: "desc" }}
      searchable={{ placeholder: "Rechercher un mot-clé…", keys: ["query"] }}
      exportFileName="positions-elements-serp"
      caption="Éléments de la page de résultats présents, par mot-clé"
      emptyLabel="Aucun mot-clé relevé pour le moment."
      pageSize={10}
    />
  );
}
