"use client";

import { STICKY_ACTION_WIDE } from "@/components/seo/search-console/sticky-action";
import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { DataTable, DeltaBadge, formatCount, type DataColumn } from "@/components/seo/ui";
import { pointsUnit } from "@/components/seo/ui/format";
import type { DiscoveryRow } from "@/lib/seo/competitors-types";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { AddCompetitorButton } from "./add-competitor-button";
import { formatVisibility } from "./format";

/** Tableau de découverte : domaines, mots-clés en top 3 / 10 / 20, visibilité, variation et ajout aux concurrents suivis. */
export function DiscoveryTable({
  siteId,
  rows,
  fileName,
  caption,
  sortKey = "visibility",
  trackedCount,
  maxTracked,
  showDelta,
  emptyLabel,
}: {
  siteId: string;
  rows: DiscoveryRow[];
  fileName: string;
  caption: string;
  sortKey?: "visibility" | "delta";
  trackedCount: number;
  maxTracked: number;
  /** Colonne de variation (inutile pour les nouveaux venus, absents de la semaine de référence). */
  showDelta: boolean;
  emptyLabel: string;
}) {
  const full = trackedCount >= maxTracked;
  const columns = useMemo<DataColumn<DiscoveryRow>[]>(() => {
    const cols: DataColumn<DiscoveryRow>[] = [
      {
        key: "domain",
        header: "Domaine",
        accessor: (r) => r.domain,
        render: (r) => {
          const href = safeHttpUrl(`https://${r.domain}`);
          return (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-40 items-center gap-1 break-all font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60">
                  {r.domain}
                  <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="sr-only">(nouvel onglet)</span>
                </a>
              ) : (
                <span className="inline-block min-w-40 break-all font-medium">{r.domain}</span>
              )}
              {r.tracked && <span className="rounded-md bg-ok/10 px-1.5 py-0.5 text-[0.7rem] font-medium text-ok">Suivi</span>}
            </div>
          );
        },
      },
      { key: "top3", header: "Top 3", title: "Mots-clés suivis classés dans les 3 premiers résultats", numeric: true, hideOnMobile: true, accessor: (r) => r.top3, render: (r) => formatCount(r.top3) },
      { key: "top10", header: "Top 10", title: "Mots-clés suivis classés dans les 10 premiers résultats", numeric: true, accessor: (r) => r.top10, render: (r) => formatCount(r.top10) },
      { key: "top20", header: "Top 20", title: "Mots-clés suivis classés dans les 20 premiers résultats", numeric: true, hideOnMobile: true, accessor: (r) => r.top20, render: (r) => formatCount(r.top20) },
      {
        key: "visibility",
        header: "Visibilité",
        numeric: true,
        title: "Part des clics possibles captée sur les mots-clés suivis",
        accessor: (r) => r.visibilityPct,
        render: (r) => formatVisibility(r.visibilityPct),
        csv: (r) => Number(r.visibilityPct.toFixed(2)),
      },
    ];
    if (showDelta) {
      cols.push({
        key: "delta",
        header: "Variation",
        numeric: true,
        title: "Variation de visibilité en points depuis la semaine de référence",
        accessor: (r) => r.deltaPct,
        render: (r) => <DeltaBadge change={r.deltaPct} mode="absolute" absolute={r.deltaPct} unit={pointsUnit(r.deltaPct)} />,
        csv: (r) => (r.deltaPct === null ? null : Number(r.deltaPct.toFixed(2))),
      });
    }
    cols.push({
      key: "action",
      header: "Action",
      title: "Ajouter ce domaine à vos concurrents suivis",
      sortable: false,
      accessor: () => null,
      csv: () => null,
      render: (r) => (r.tracked ? <span className="text-xs text-muted-foreground">Déjà suivi</span> : <AddCompetitorButton siteId={siteId} domain={r.domain} full={full} maxTracked={maxTracked} />),
    });
    return cols;
  }, [siteId, full, maxTracked, showDelta]);

  return (
    <DataTable
      stickyFirstColumn
      className={STICKY_ACTION_WIDE}
      columns={columns}
      rows={rows}
      getRowId={(r) => r.domain}
      defaultSort={{ key: sortKey, direction: "desc" }}
      pageSize={10}
      exportFileName={fileName}
      caption={caption}
      emptyLabel={emptyLabel}
    />
  );
}
