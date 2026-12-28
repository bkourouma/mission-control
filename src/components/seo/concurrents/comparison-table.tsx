"use client";

import { useMemo } from "react";
import { DataTable, DeltaBadge, formatCount, formatPosition, type DataColumn } from "@/components/seo/ui";
import type { ComparisonRow } from "@/lib/seo/competitors-types";
import { diff, formatVisibility } from "./format";
import { pointsUnit } from "@/components/seo/ui/format";
import { RANKED_AVERAGE_DEFINITION } from "@/lib/seo/rank-metrics-average";

/** Tableau comparatif du site et des concurrents suivis (tri, export CSV). Les colonnes secondaires sont masquées sur téléphone. */
export function ComparisonTable({ rows, siteDomain }: { rows: ComparisonRow[]; siteDomain: string }) {
  const columns = useMemo<DataColumn<ComparisonRow>[]>(
    () => [
      {
        key: "domain",
        header: "Domaine",
        accessor: (r) => r.domain,
        render: (r) => (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="min-w-40 break-all font-medium">{r.domain}</span>
            {r.isSite && <span className="rounded-md bg-primary/15 px-1.5 py-0.5 text-[0.7rem] font-medium text-primary">Votre site</span>}
          </div>
        ),
      },
      {
        key: "visibility",
        header: "Visibilité",
        numeric: true,
        title: "Part des clics possibles captée sur les mots-clés suivis",
        accessor: (r) => r.current?.visibilityPct ?? null,
        render: (r) => {
          const delta = diff(r.current?.visibilityPct, r.previous?.visibilityPct);
          return (
            <div className="flex flex-col items-end gap-0.5">
              <span>{formatVisibility(r.current?.visibilityPct)}</span>
              {r.previous && <DeltaBadge change={delta} mode="absolute" absolute={delta} unit={pointsUnit(delta)} />}
            </div>
          );
        },
        csv: (r) => (r.current ? Number(r.current.visibilityPct.toFixed(2)) : null),
      },
      {
        key: "position",
        header: "Position moy.",
        numeric: true,
        title: `${RANKED_AVERAGE_DEFINITION} Plus petit = meilleur.`,
        accessor: (r) => r.current?.averagePosition ?? null,
        render: (r) => formatPosition(r.current?.averagePosition),
        csv: (r) => (r.current?.averagePosition != null ? Number(r.current.averagePosition.toFixed(2)) : null),
      },
      {
        key: "traffic",
        header: "Trafic estimé",
        numeric: true,
        hideOnMobile: true,
        title: "Visites mensuelles estimées",
        accessor: (r) => r.current?.estimatedTraffic ?? null,
        render: (r) => formatCount(r.current?.estimatedTraffic),
        csv: (r) => (r.current ? Math.round(r.current.estimatedTraffic) : null),
      },
      {
        key: "top10",
        header: "Top 10",
        numeric: true,
        hideOnMobile: true,
        title: "Mots-clés dans les 10 premiers résultats",
        accessor: (r) => r.current?.top10 ?? null,
        render: (r) => formatCount(r.current?.top10),
      },
      {
        key: "features",
        header: "Éléments SERP occupés",
        numeric: true,
        hideOnMobile: true,
        title: "Éléments de la page de résultats occupés (n/d tant que les relevés ne gardent pas les occupants)",
        accessor: (r) => r.occupiedFeatures,
        render: (r) => (r.occupiedFeatures === null ? <span className="text-muted-foreground">n/d</span> : formatCount(r.occupiedFeatures)),
        csv: (r) => r.occupiedFeatures ?? "n/d",
      },
    ],
    [],
  );

  return (
    <DataTable
      stickyFirstColumn
      columns={columns}
      rows={rows}
      getRowId={(r) => r.domain}
      defaultSort={{ key: "visibility", direction: "desc" }}
      pageSize={25}
      exportFileName={`comparaison-${siteDomain}`}
      caption="Comparaison du site et des concurrents suivis"
      emptyLabel="Aucune donnée à comparer."
    />
  );
}

