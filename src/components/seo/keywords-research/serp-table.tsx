"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useMemo, useState } from "react";
import { SERP_OVERVIEW_SIZE, type KeywordSerpOverview } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { buildSerpRowView, nextSort, sortSerpRows, type SerpSort, type SerpSortKey } from "./serp-table-logic";

const COLUMNS: { key: SerpSortKey | null; label: string; align: "left" | "right"; hideOnMobile?: boolean }[] = [
  { key: "position", label: "Position", align: "left" },
  { key: null, label: "Page", align: "left" },
  { key: null, label: "Domaine", align: "left", hideOnMobile: true },
  { key: "estimatedTraffic", label: "Trafic estimé", align: "right" },
  { key: "keywordsCount", label: "Mots-clés de la page", align: "right", hideOnMobile: true },
];

/**
 * Les dix premiers résultats de Google pour le mot-clé : position, page, domaine, trafic estimé, mots-clés de la page.
 * Seules les adresses http(s) sont des liens ; une donnée inconnue s'affiche « — ». Le tableau défile dans son conteneur.
 */
export function SerpTop10Table({ serp, className }: { serp: KeywordSerpOverview; className?: string }) {
  const [sort, setSort] = useState<SerpSort>({ key: "position", direction: "asc" });
  const rows = useMemo(() => sortSerpRows(serp.rows.slice(0, SERP_OVERVIEW_SIZE), sort.key, sort.direction), [serp.rows, sort]);

  if (serp.rows.length === 0) {
    return <p className={cn("text-sm text-muted-foreground", className)}>Aucun résultat à afficher pour ce mot-clé.</p>;
  }

  return (
    <div className={cn("min-w-0 overflow-x-auto rounded-lg border border-border", className)}>
      <table className="w-full min-w-0 border-collapse text-sm">
        <caption className="sr-only">{`Les ${Math.min(serp.rows.length, SERP_OVERVIEW_SIZE)} premiers résultats de Google pour « ${serp.query} »`}</caption>
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            {COLUMNS.map((col) => {
              const active = col.key !== null && sort.key === col.key;
              const ariaSort = active ? (sort.direction === "asc" ? "ascending" : "descending") : col.key ? "none" : undefined;
              const Icon = active ? (sort.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
              return (
                <th
                  key={col.label}
                  scope="col"
                  aria-sort={ariaSort}
                  className={cn("px-3 py-2 font-medium", col.align === "right" ? "text-right" : "text-left", col.hideOnMobile && "hidden sm:table-cell")}
                >
                  {col.key ? (
                    <button
                      type="button"
                      onClick={() => setSort((s) => nextSort(s, col.key as SerpSortKey))}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10",
                        col.align === "right" && "flex-row-reverse",
                      )}
                    >
                      {col.label}
                      <Icon className="size-3" aria-hidden />
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const view = buildSerpRowView(row);
            return (
              <tr key={`${row.position}-${row.url ?? row.title ?? ""}`} className="border-t border-border align-top">
                <td className="px-3 py-2 tabular-nums font-medium">{view.position}</td>
                <td className="max-w-[16rem] min-w-0 px-3 py-2 sm:max-w-md">
                  {view.title ? <p className="break-words font-medium">{view.title}</p> : <p className="text-muted-foreground">—</p>}
                  {view.href ? (
                    <a href={view.href} target="_blank" rel="noopener noreferrer" className="break-all text-xs text-info underline-offset-2 hover:underline">
                      {view.urlText}
                      <span className="sr-only"> (s’ouvre dans un nouvel onglet)</span>
                    </a>
                  ) : view.urlText ? (
                    <span className="break-all text-xs text-muted-foreground">{view.urlText}</span>
                  ) : null}
                </td>
                <td className="hidden px-3 py-2 break-all sm:table-cell">{view.domain ?? <span className="text-muted-foreground">—</span>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{view.traffic}</td>
                <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">{view.keywords}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
