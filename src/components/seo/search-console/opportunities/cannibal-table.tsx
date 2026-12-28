"use client";

import { STICKY_ACTION } from "@/components/seo/search-console/sticky-action";
import { Download } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { csvBlob, toCsv, type LogicColumn } from "@/components/seo/ui/data-table-logic";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { TableSortRow } from "../table-sort-row";
import { formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import type { CannibalRow } from "@/lib/seo/gsc-opportunities";
import { cannibalCsvLines, cannibalEmptyText, reasonLabel, type CannibalCsvLine } from "./logic";
import { OptimizeLink } from "./optimize-link";
import { PageCell } from "./page-cell";

const CSV_COLUMNS: Array<LogicColumn<CannibalCsvLine>> = [
  { key: "query", header: "Requête", accessor: (l) => l.query },
  { key: "queryImpressions", header: "Impressions de la requête", accessor: (l) => l.queryImpressions },
  { key: "page", header: "Page", accessor: (l) => l.page },
  { key: "share", header: "Part des impressions (%)", accessor: (l) => l.impressionsShare },
  { key: "impressions", header: "Impressions de la page", accessor: (l) => l.impressions },
  { key: "clicks", header: "Clics", accessor: (l) => l.clicks },
  { key: "position", header: "Position", accessor: (l) => l.position },
  { key: "preferred", header: "Page à privilégier", accessor: (l) => l.preferred },
  { key: "reason", header: "Raison", accessor: (l) => l.reason },
];

function exportCsv(rows: readonly CannibalRow[]) {
  const url = URL.createObjectURL(csvBlob(toCsv(CSV_COLUMNS, cannibalCsvLines(rows))));
  const link = document.createElement("a");
  link.href = url;
  link.download = "search-console-cannibalisation.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function CannibalTable({ siteId, rows }: { siteId: string; rows: CannibalRow[] }) {
  const columns = useMemo<Array<DataColumn<CannibalRow>>>(
    () => [
      { key: "query", header: "Requête", accessor: (r) => r.query, className: "max-w-[10rem] sm:max-w-xs", render: (r) => <span className="block truncate" title={r.query}>{r.query}</span> },
      { key: "impressions", header: "Impressions", numeric: true, accessor: (r) => r.impressions, render: (r) => formatCount(r.impressions) },
      { key: "clicks", header: "Clics", numeric: true, hideOnMobile: true, accessor: (r) => r.clicks, render: (r) => formatCount(r.clicks) },
      { key: "position", header: "Position", title: "Position moyenne dans Google (1 = première place)", numeric: true, hideOnMobile: true, accessor: (r) => r.position, render: (r) => formatPosition(r.position, 1) },
      {
        key: "pages",
        header: "Pages",
        title: "Pages du site qui se disputent la requête : ouvrez la ligne pour voir la répartition",
        accessor: (r) => r.pages.length,
        className: "min-w-[12rem]",
        render: (r) => (
          <details className="group text-left">
            <summary className="cursor-pointer rounded-sm text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
              {r.pages.length} pages en concurrence
            </summary>
            <ul className="mt-2 space-y-1.5 text-xs">
              {r.pages.map((p) => (
                <li key={p.page} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
                  <PageCell url={p.page} />
                  <span className="tabular-nums text-muted-foreground">
                    {formatPercent(p.share, 0)} des impressions · {formatCount(p.clicks)} clics · position {formatPosition(p.position, 1)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ),
      },
      {
        key: "preferred",
        header: "Page à privilégier",
        accessor: (r) => r.preferredPage,
        className: "max-w-[10rem] sm:max-w-xs",
        render: (r) => (
          <span className="flex min-w-0 flex-col gap-0.5">
            <PageCell url={r.preferredPage} />
            <span className="text-xs text-muted-foreground">Raison : {reasonLabel(r.preferredReason)}</span>
          </span>
        ),
      },
      { key: "action", header: "Action", sortable: false, accessor: () => null, render: (r) => <OptimizeLink siteId={siteId} page={r.preferredPage} keyword={r.query} /> },
    ],
    [siteId],
  );
  return (
    <TableSortRow>
      <DataTable
        stickyFirstColumn
          className={STICKY_ACTION}
        columns={columns}
        rows={rows}
        getRowId={(r) => r.query}
        defaultSort={{ key: "impressions", direction: "desc" }}
        searchable={{ placeholder: "Rechercher une requête…", keys: ["query"] }}
        caption="Requêtes disputées par plusieurs pages"
        emptyLabel={cannibalEmptyText()}
        toolbar={
          <Button type="button" variant="outline" size="sm" onClick={() => exportCsv(rows)} disabled={rows.length === 0} className="ml-auto">
            <Download aria-hidden /> Exporter en CSV
          </Button>
        }
      />
    </TableSortRow>
  );
}
