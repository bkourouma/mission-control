"use client";

import { STICKY_ACTION, STICKY_BEFORE_ACTION } from "@/components/seo/search-console/sticky-action";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { TableSortRow } from "../table-sort-row";
import { formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import type { StrikingRow } from "@/lib/seo/gsc-opportunities";
import { curveSentence, strikingEmptyText, type StrikingThresholds } from "./logic";
import { OptimizeLink } from "./optimize-link";
import { PageCell } from "./page-cell";

const round1 = (n: number) => Number(n.toFixed(1));

export function StrikingTable({
  siteId,
  rows,
  curveSource,
  thresholds,
}: {
  siteId: string;
  rows: StrikingRow[];
  curveSource: "site" | "standard";
  thresholds: StrikingThresholds;
}) {
  const target = thresholds.targetPosition;
  const columns = useMemo<Array<DataColumn<StrikingRow>>>(
    () => [
      { key: "query", header: "Requête", accessor: (r) => r.query, className: "max-w-[10rem] sm:max-w-xs lg:max-2xl:max-w-[10rem]", render: (r) => <span className="block truncate" title={r.query}>{r.query}</span> },
      { key: "page", header: "Page", accessor: (r) => r.page, csv: (r) => r.page, className: "max-w-[10rem] sm:max-w-xs lg:max-2xl:max-w-[10rem]", hideOnMobile: true, render: (r) => <PageCell url={r.page} /> },
      { key: "position", header: "Position", title: "Position moyenne dans Google (1 = première place)", numeric: true, accessor: (r) => r.position, render: (r) => formatPosition(r.position, 1), csv: (r) => round1(r.position) },
      { key: "impressions", header: "Impressions", title: "Nombre d'affichages dans les résultats de Google", numeric: true, accessor: (r) => r.impressions, render: (r) => formatCount(r.impressions) },
      { key: "clicks", header: "Clics", numeric: true, hideOnMobile: true, accessor: (r) => r.clicks, render: (r) => formatCount(r.clicks) },
      { key: "ctr", header: "CTR", title: "Taux de clic : clics divisés par impressions", numeric: true, hideOnMobile: true, accessor: (r) => r.ctr, render: (r) => formatPercent(r.ctr, 1), csv: (r) => Number((r.ctr * 100).toFixed(2)) },
      { key: "expectedClicks", header: `Clics attendus en top ${target}`, title: `Clics que la requête recevrait en position ${target}`, numeric: true, hideOnMobile: true, accessor: (r) => r.expectedClicks, render: (r) => formatCount(r.expectedClicks), csv: (r) => Math.round(r.expectedClicks) },
      { key: "gain", header: "Gain attendu", title: `Clics supplémentaires estimés en passant en position ${target}`, numeric: true, accessor: (r) => r.gain, render: (r) => <span className="font-medium">{formatCount(r.gain)}</span>, csv: (r) => Math.round(r.gain) },
      { key: "action", header: "Action", sortable: false, accessor: () => null, csv: () => null, render: (r) => <OptimizeLink siteId={siteId} page={r.page} keyword={r.query} /> },
    ],
    [siteId, target],
  );
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs text-muted-foreground">{curveSentence(curveSource, target)}</p>
      <TableSortRow>
        <DataTable
          stickyFirstColumn
          className={cn(STICKY_ACTION, STICKY_BEFORE_ACTION, "lg:max-2xl:[&_thead_th]:whitespace-normal lg:max-2xl:[&_tr>:not(:last-child)]:px-2")}
          columns={columns}
          rows={rows}
          getRowId={(r) => r.query}
          defaultSort={{ key: "gain", direction: "desc" }}
          searchable={{ placeholder: "Rechercher une requête…", keys: ["query", "page"] }}
          exportFileName="search-console-a-portee-de-main"
          caption="Requêtes à portée de main"
          emptyLabel={strikingEmptyText(thresholds)}
        />
      </TableSortRow>
    </div>
  );
}
