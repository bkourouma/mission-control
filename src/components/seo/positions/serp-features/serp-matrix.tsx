"use client";

import { FeatureChips, PositionValue } from "@/components/seo/rank/cells";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { formatCount } from "@/components/seo/ui/format";
import type { SerpFeaturesView } from "@/lib/seo/rank-metrics-types";
import { SERP_FEATURES, SERP_FEATURE_LABELS, type SerpFeature } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import { FEATURE_CELL_LABELS, featureCellRank, featureCellState } from "./logic";

type Row = SerpFeaturesView["matrix"][number];

function featureColumn(feature: SerpFeature): DataColumn<Row> {
  return {
    key: feature,
    header: SERP_FEATURE_LABELS[feature],
    hideOnMobile: true,
    accessor: (r) => featureCellRank(featureCellState(r.features, r.ownFeatures, feature)),
    csv: (r) => FEATURE_CELL_LABELS[featureCellState(r.features, r.ownFeatures, feature)],
    render: (r) => {
      const state = featureCellState(r.features, r.ownFeatures, feature);
      if (state === "none") return <span className="text-muted-foreground">—</span>;
      return (
        <span className={cn("inline-flex items-start gap-1 text-xs", state === "owned" ? "font-medium text-ok" : "text-muted-foreground")}>
          <span aria-hidden>{state === "owned" ? "✓" : "•"}</span>
          <span>{state === "owned" ? "Occupé par votre site" : "Présent, occupé par un autre site"}</span>
        </span>
      );
    },
  };
}

const COLUMNS: DataColumn<Row>[] = [
  {
    key: "query",
    header: "Mot-clé",
    accessor: (r) => r.query,
    render: (r) => (
      <div className="min-w-0">
        <span className="font-medium break-words">{r.query}</span>
        {/* Téléphone : les éléments présents passent sous le mot-clé (les colonnes détaillées sont masquées). */}
        <div className="mt-1 md:hidden">
          <FeatureChips features={r.features} own={r.ownFeatures} />
        </div>
      </div>
    ),
  },
  { key: "position", header: "Position", numeric: true, accessor: (r) => r.position, render: (r) => <PositionValue position={r.position} /> },
  { key: "volume", header: "Volume", numeric: true, hideOnMobile: true, accessor: (r) => r.volume, render: (r) => (r.volume === null ? "—" : formatCount(r.volume)) },
  ...SERP_FEATURES.map(featureColumn),
];

/** Matrice par mot-clé : un indicateur par élément (occupé / présent, autre site / —). Recherche, tri, export CSV. */
export function SerpMatrix({ matrix }: { matrix: Row[] }) {
  return (
    <DataTable
      columns={COLUMNS}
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
