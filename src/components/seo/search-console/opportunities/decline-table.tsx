"use client";

import { STICKY_ACTION } from "@/components/seo/search-console/sticky-action";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { TableSortRow } from "../table-sort-row";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount } from "@/components/seo/ui/format";
import type { DeclineRow, DeclineWindows } from "@/lib/seo/gsc-opportunities";
import { declineKeyword, DECLINE_EMPTY_TEXT, declineThresholdsSentence, declineWindowsSentence, formatSignedDelta, lossesCsv, lossText, yearAgoText } from "./logic";
import { OptimizeLink } from "./optimize-link";
import { PageCell } from "./page-cell";

export function DeclineTable({ siteId, rows, windows }: { siteId: string; rows: DeclineRow[]; windows: DeclineWindows }) {
  const columns = useMemo<Array<DataColumn<DeclineRow>>>(
    () => [
      { key: "page", header: "Page", accessor: (r) => r.page, className: "max-w-[10rem] sm:max-w-xs lg:max-2xl:max-w-[10rem]", render: (r) => <PageCell url={r.page} /> },
      { key: "clicks", header: "Clics 90 j", title: "Clics sur les 90 derniers jours", numeric: true, accessor: (r) => r.clicks, render: (r) => formatCount(r.clicks) },
      { key: "previousClicks", header: "Clics 90 j précédents", title: "Clics sur les 90 jours d'avant", numeric: true, hideOnMobile: true, accessor: (r) => r.previousClicks, render: (r) => formatCount(r.previousClicks) },
      { key: "delta", header: "Écart", title: "Clics perdus ou gagnés", numeric: true, accessor: (r) => r.delta, render: (r) => formatSignedDelta(r.delta) },
      {
        key: "change",
        header: "Variation %",
        numeric: true,
        accessor: (r) => r.change,
        csv: (r) => Number((r.change * 100).toFixed(1)),
        render: (r) => <DeltaBadge change={r.change} showArrow={false} />,
      },
      {
        key: "yearAgo",
        header: "Même période l'an dernier",
        title: "Variation des clics par rapport aux mêmes 90 jours un an plus tôt",
        numeric: true,
        hideOnMobile: true,
        accessor: (r) => r.yearAgoChange,
        csv: (r) => (r.yearAgoChange === null ? yearAgoText(r) : Number((r.yearAgoChange * 100).toFixed(1))),
        render: (r) => (r.yearAgoChange === null ? <span className="text-xs text-muted-foreground">{yearAgoText(r)}</span> : <DeltaBadge change={r.yearAgoChange} showArrow={false} />),
      },
      {
        key: "losses",
        header: "Requêtes qui ont le plus perdu",
        sortable: false,
        hideOnMobile: true,
        accessor: (r) => lossesCsv(r.losses),
        className: "min-w-[12rem] text-left",
        render: (r) =>
          r.losses.length === 0 ? (
            <span className="text-xs text-muted-foreground">—</span>
          ) : (
            <ul className="space-y-0.5 text-xs">
              {r.losses.map((l) => (
                <li key={l.query} className="truncate" title={lossText(l)}>
                  {lossText(l)}
                </li>
              ))}
            </ul>
          ),
      },
      { key: "action", header: "Action", sortable: false, accessor: () => null, csv: () => null, render: (r) => <OptimizeLink siteId={siteId} page={r.page} keyword={declineKeyword(r)} /> },
    ],
    [siteId],
  );
  return (
    <div className="min-w-0 space-y-2">
      <div className="space-y-0.5 text-xs text-muted-foreground">
        <p>{declineWindowsSentence(windows)}</p>
        <p>{declineThresholdsSentence()}</p>
      </div>
      <TableSortRow>
        <DataTable
          stickyFirstColumn
          className={cn(STICKY_ACTION, "lg:max-2xl:[&_thead_th]:whitespace-normal")}
          columns={columns}
          rows={rows}
          getRowId={(r) => r.page}
          defaultSort={{ key: "delta", direction: "asc" }}
          searchable={{ placeholder: "Rechercher une page…", keys: ["page"] }}
          exportFileName="search-console-contenus-en-declin"
          caption="Pages dont les clics baissent"
          emptyLabel={DECLINE_EMPTY_TEXT}
        />
      </TableSortRow>
    </div>
  );
}

