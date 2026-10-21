"use client";

import { useMemo } from "react";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { cn } from "@/lib/utils";
import { averageLabel, changeLabel, competitorRows, gapLabel, percentLabel, type CompetitorRow } from "./logic";
import type { CompetitorStat } from "@/lib/serp";

/** « +4,2 pts » avec flèche ET texte pour lecteur d'écran : jamais la couleur seule. */
export function Change({ value, quiet }: { value: number | null; quiet?: boolean }) {
  if (value === null && quiet) return null;
  const c = changeLabel(value);
  const arrow = c.tone === "good" ? "▲" : c.tone === "bad" ? "▼" : "";
  return (
    <span className={cn("text-xs font-medium tabular-nums whitespace-nowrap", c.tone === "good" ? "text-ok" : c.tone === "bad" ? "text-high" : "text-muted-foreground")}>
      {arrow && <span aria-hidden>{arrow} </span>}
      <span aria-hidden>{c.text}</span>
      <span className="sr-only">{c.sr}</span>
    </span>
  );
}

/** Classement des domaines présents sur les 1res pages des mots-clés objectifs. */
export function CompetitorsTable({ competitors, total }: { competitors: CompetitorStat[]; total: number }) {
  const rows = useMemo(() => competitorRows(competitors), [competitors]);
  const max = Math.max(1, ...competitors.map((c) => c.visibility));

  const columns = useMemo<DataColumn<CompetitorRow>[]>(
    () => [
      {
        key: "domain",
        header: "Domaine",
        accessor: (c) => c.domain,
        render: (c) =>
          safeHttpUrl(c.bestUrl) && !c.self ? (
            <a
              href={safeHttpUrl(c.bestUrl) as string}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="-my-2 inline-flex min-h-10 max-w-48 items-center py-2 underline-offset-2 hover:underline"
              title={`Meilleure page : ${c.bestUrl}`}
            >
              <span className="truncate">{c.domain}</span>
            </a>
          ) : (
            <span className={cn("block max-w-48 truncate", c.self && "font-medium")}>{c.self ? `${c.domain} (ce site)` : c.domain}</span>
          ),
      },
      {
        key: "visibility",
        header: "Visibilité",
        title: "Part de visibilité : 100 % = 1er sur tous les mots-clés",
        accessor: (c) => c.visibility,
        numeric: true,
        render: (c) => (
          <div className="flex min-w-28 items-center justify-end gap-2">
            <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
              <div className={cn("h-full rounded-full", c.self ? "bg-primary" : "bg-muted-foreground/60")} style={{ width: `${(c.visibility / max) * 100}%` }} />
            </div>
            <span className="w-14 text-right text-xs tabular-nums">{percentLabel(c.visibility)}</span>
          </div>
        ),
        csv: (c) => c.visibility,
      },
      {
        key: "keywords",
        header: "1re page",
        title: "Mots-clés où le domaine est en 1re page",
        accessor: (c) => c.keywords,
        numeric: true,
        render: (c) => (
          <>
            {c.keywords}
            <span className="text-muted-foreground"> / {total}</span>
          </>
        ),
      },
      { key: "top3", header: "Top 3", accessor: (c) => c.top3, numeric: true, hideOnMobile: true },
      {
        key: "avg",
        header: "Pos. moy.",
        title: "Position moyenne là où le domaine apparaît",
        accessor: (c) => c.avgPosition,
        numeric: true,
        hideOnMobile: true,
        render: (c) => <span className="text-muted-foreground">{averageLabel(c.avgPosition)}</span>,
        csv: (c) => c.avgPosition,
      },
      {
        key: "change",
        header: "Évol.",
        title: "Évolution de la visibilité depuis le relevé précédent",
        accessor: (c) => c.change,
        numeric: true,
        render: (c) => <Change value={c.change} quiet />,
      },
      {
        key: "gap",
        header: "Écart",
        title: "Visibilité du domaine moins celle du site, en points",
        accessor: (c) => c.gap,
        numeric: true,
        hideOnMobile: true,
        render: (c) => <span className="text-xs text-muted-foreground">{gapLabel(c.gap)}</span>,
        csv: (c) => c.gap,
      },
    ],
    [max, total],
  );

  return (
    <DataTable
      columns={columns}
      rows={rows}
      getRowId={(c) => c.domain}
      defaultSort={{ key: "visibility", direction: "desc" }}
      pageSize={25}
      exportFileName="positions-concurrents"
      caption="Classement des domaines présents sur les 1res pages Google des mots-clés objectifs"
      emptyLabel="Aucun relevé pour l'instant."
    />
  );
}
