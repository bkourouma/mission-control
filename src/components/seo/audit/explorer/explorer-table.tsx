import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { columnAlign, columnLabel, type ExplorerColumnKey } from "../columns-logic";
import {
  PAGE_SIZE_OPTIONS,
  ariaSortOf,
  cellView,
  gscCellText,
  isSortableColumn,
  type ExplorerRowView,
  type ExplorerView,
  type PaginationInfo,
} from "./explorer-logic";

export type ExplorerTableProps = {
  columns: readonly ExplorerColumnKey[];
  rows: readonly ExplorerRowView[];
  sort: ExplorerView["sort"];
  dir: ExplorerView["dir"];
  /** Clic sur un en-tête triable (le tri se fait sur le serveur). */
  onSort: (key: ExplorerColumnKey) => void;
  /** Colonnes Search Console à ajouter à droite (vide : aucune). Jamais triables. */
  gscColumns?: readonly { key: "gscImpressions" | "gscClicks"; label: string }[];
  /** Requête en cours : le tableau est signalé comme occupé et les tris sont suspendus. */
  loading?: boolean;
};

const ALIGN_CLASS = { left: "text-left", right: "text-right tabular-nums", center: "text-center" } as const;

/**
 * Tableau des pages de l'explorateur. Sur téléphone il défile horizontalement DANS son cadre ; la page ne défile jamais
 * latéralement. Sur grand écran les cellules passent à la ligne.
 */
export function ExplorerTable({ columns, rows, sort, dir, onSort, loading = false, gscColumns = [] }: ExplorerTableProps) {
  return (
    <div
      role="region"
      aria-label="Tableau des pages explorées (défilement horizontal possible)"
      tabIndex={0}
      className={cn("max-w-full overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring/60 md:overflow-x-visible", loading && "opacity-70 transition-opacity")}
    >
      <table className="w-full border-collapse text-sm max-md:min-w-max" aria-busy={loading || undefined}>
        <caption className="sr-only">Pages explorées lors de l&apos;audit</caption>
        <thead className="bg-card shadow-[0_1px_0_var(--border)]">
          <tr>
            {columns.map((key) => {
              const sortable = isSortableColumn(key);
              const state = ariaSortOf({ sort, dir }, key);
              const align = columnAlign(key);
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={sortable ? state : undefined}
                  className={cn("px-3 py-2 align-bottom text-xs font-medium text-muted-foreground", align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left")}
                >
                  {sortable ? (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => onSort(key)}
                      className={cn(
                        "-my-2 inline-flex min-h-8 items-center gap-1 rounded-sm py-2 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60 pointer-coarse:min-h-10",
                        align === "right" && "flex-row-reverse text-right",
                        state !== "none" && "text-foreground",
                      )}
                    >
                      {columnLabel(key)}
                      {state === "ascending" ? (
                        <ArrowUp className="size-3 shrink-0" aria-hidden />
                      ) : state === "descending" ? (
                        <ArrowDown className="size-3 shrink-0" aria-hidden />
                      ) : (
                        <ChevronsUpDown className="size-3 shrink-0 opacity-50" aria-hidden />
                      )}
                      {state !== "none" ? <span className="sr-only">{state === "ascending" ? " (tri croissant)" : " (tri décroissant)"}</span> : null}
                    </button>
                  ) : (
                    columnLabel(key)
                  )}
                </th>
              );
            })}
            {gscColumns.map((g) => (
              <th key={g.key} scope="col" className="px-3 py-2 text-right align-bottom text-xs font-medium text-muted-foreground">
                {g.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border">
              {columns.map((key) => {
                const cell = cellView(key, row.values[key]);
                const align = columnAlign(key);
                return (
                  <td key={key} className={cn("max-w-[18rem] px-3 py-2 align-top break-words md:max-w-[22rem]", ALIGN_CLASS[align], key === "url" && "break-all")}>
                    {cell.empty ? (
                      <span className="text-muted-foreground">{cell.text}</span>
                    ) : cell.href ? (
                      <a href={cell.href} target="_blank" rel="noopener noreferrer" title={cell.href} className="text-primary underline-offset-2 hover:underline">
                        {cell.text}
                        <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
                      </a>
                    ) : (
                      cell.text
                    )}
                  </td>
                );
              })}
              {gscColumns.map((g) => {
                const text = gscCellText(row[g.key]);
                return (
                  <td key={g.key} className={cn("px-3 py-2 text-right align-top tabular-nums", text === "—" && "text-muted-foreground")}>
                    {text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type ExplorerPaginationProps = {
  info: PaginationInfo;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  disabled?: boolean;
};

/** Pagination serveur : « 1–50 sur N », taille de page (25, 50, 100, 200), page précédente / suivante. */
export function ExplorerPagination({ info, pageSize, onPage, onPageSize, disabled = false }: ExplorerPaginationProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
      <p aria-live="polite" className="tabular-nums">
        {info.rangeLabel}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          Lignes par page
          <NativeSelect
            value={pageSize}
            disabled={disabled}
            onChange={(e) => onPageSize(Number(e.target.value))}
            className="h-7 w-auto pr-1 text-xs pointer-coarse:h-10"
          >
            {PAGE_SIZE_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </NativeSelect>
        </label>
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon-sm" className="pointer-coarse:size-10" aria-label="Page précédente" disabled={disabled || !info.hasPrev} onClick={() => onPage(info.page - 1)}>
            <ChevronLeft aria-hidden />
          </Button>
          <span className="min-w-16 text-center tabular-nums">
            {info.page} / {info.pageCount}
          </span>
          <Button type="button" variant="outline" size="icon-sm" className="pointer-coarse:size-10" aria-label="Page suivante" disabled={disabled || !info.hasNext} onClick={() => onPage(info.page + 1)}>
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
