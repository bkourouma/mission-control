"use client";

/**
 * Tableau de données générique du module SEO : recherche, tri, pagination, export CSV, état vide et chargement.
 *
 * IMPORTANT : DataTable est un composant CLIENT. Les fonctions `accessor`, `render`, `csv`, `getRowId` et `onRowClick`
 * ne peuvent pas traverser la frontière serveur → client (une fonction n'est pas sérialisable). La page qui l'utilise doit
 * donc définir ses colonnes DANS un composant client (fichier avec "use client") et lui passer les données (sérialisables)
 * en props depuis la page serveur.
 */
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Download, Search, SearchX, X } from "lucide-react";
import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ScrollFrame } from "@/components/ui/scroll-row";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  csvBlob,
  filterRows,
  paginate,
  sortRows,
  toCsv,
  type CellValue,
  type SortState,
} from "./data-table-logic";

export interface DataColumn<T> {
  key: string;
  header: string;
  /** Valeur utilisée pour le tri, la recherche et (à défaut de `csv`) l'export. */
  accessor: (row: T) => string | number | null;
  /** Affichage de la cellule (défaut : la valeur de `accessor`, « — » si vide). */
  render?: (row: T) => ReactNode;
  /** Colonne de chiffres : alignée à droite, chiffres tabulaires, tri décroissant au premier clic. */
  numeric?: boolean;
  /** Triable au clic sur l'en-tête (défaut : oui). */
  sortable?: boolean;
  className?: string;
  /** Masquée sous la largeur « md » (téléphone). */
  hideOnMobile?: boolean;
  /** Valeur exportée en CSV (défaut : `accessor`). */
  csv?: (row: T) => string | number | null;
  /** Largeur CSS de la colonne (ex. « 8rem »). */
  width?: string;
  /** Infobulle d'aide sur l'en-tête. */
  title?: string;
}

export interface DataTableProps<T> {
  columns: DataColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  defaultSort?: { key: string; direction: "asc" | "desc" };
  /** Lignes par page (défaut 25). */
  pageSize?: number;
  /** Champ de recherche ; `keys` limite les colonnes cherchées (défaut : toutes). */
  searchable?: boolean | { placeholder?: string; keys?: string[] };
  /** Nom du fichier (sans extension) : si fourni, affiche « Exporter en CSV ». L'export porte sur toutes les lignes filtrées et triées. */
  exportFileName?: string;
  emptyLabel?: string;
  loading?: boolean;
  /** Légende lue par les lecteurs d'écran (masquée à l'écran). */
  caption?: string;
  /** Zone libre dans la barre d'outils (filtres, boutons…). */
  toolbar?: ReactNode;
  className?: string;
  onRowClick?: (row: T) => void;
  /** La première colonne reste visible pendant le défilement horizontal. */
  stickyFirstColumn?: boolean;
}

const PAGE_SIZES = [10, 25, 50, 100];
const SKELETON_ROWS = 6;
const nf = new Intl.NumberFormat("fr-FR");

function defaultCell(value: CellValue): ReactNode {
  if (value === null || value === undefined || (typeof value === "number" && Number.isNaN(value))) {
    return <span className="text-muted-foreground">—</span>;
  }
  return typeof value === "number" ? nf.format(value) : value;
}

export function DataTable<T>({
  columns,
  rows,
  getRowId,
  defaultSort,
  pageSize: initialPageSize = 25,
  searchable = false,
  exportFileName,
  emptyLabel = "Aucune donnée pour cette période.",
  loading = false,
  caption,
  toolbar,
  className,
  onRowClick,
  stickyFirstColumn = false,
}: DataTableProps<T>) {
  const searchId = useId();
  const [sort, setSort] = useState<SortState | null>(defaultSort ?? null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);

  const searchConfig = typeof searchable === "object" ? searchable : null;
  const hasSearch = searchable !== false;

  const processed = useMemo(
    () => sortRows(filterRows(rows, columns, hasSearch ? query : "", searchConfig?.keys), columns, sort),
    [rows, columns, query, sort, hasSearch, searchConfig?.keys],
  );
  const info = paginate(processed.length, page, pageSize);
  const visible = processed.slice(info.start, info.end);
  // Tout tient sur une page : ni changement de page ni choix du nombre de lignes. Comparé aussi à la valeur
  // d'origine pour qu'on puisse toujours revenir d'un choix plus grand (50 lignes) au découpage initial.
  const paginated = processed.length > Math.min(pageSize, initialPageSize);

  function toggleSort(column: DataColumn<T>) {
    setPage(1);
    setSort((current) => {
      if (current?.key === column.key) return { key: column.key, direction: current.direction === "asc" ? "desc" : "asc" };
      return { key: column.key, direction: column.numeric ? "desc" : "asc" };
    });
  }

  function exportCsv() {
    if (!exportFileName) return;
    const url = URL.createObjectURL(csvBlob(toCsv(columns, processed)));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${exportFileName}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function onRowKey(event: KeyboardEvent<HTMLTableRowElement>, row: T) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onRowClick?.(row);
    }
  }

  const showToolbar = hasSearch || toolbar || exportFileName;
  const colCount = columns.length;
  const cellBase = "px-3 py-2 align-middle";
  // Fond hérité de la ligne (opaque) pour que les colonnes défilent dessous sans transparaître.
  const stickyCell = (index: number) =>
    stickyFirstColumn && index === 0
      ? "sticky left-0 z-1 bg-inherit shadow-[inset_-1px_0_0_var(--border)] group-data-[hidden-left=true]/frame:shadow-[inset_-1px_0_0_var(--border),6px_0_8px_-6px_var(--shadow-ambient)]"
      : undefined;
  const mobileClass = (c: DataColumn<T>) => (c.hideOnMobile ? "hidden md:table-cell" : undefined);

  return (
    <div className={cn("flex min-w-0 max-w-full flex-col gap-3", className)}>
      {showToolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          {hasSearch ? (
            <div className="relative w-full min-w-0 sm:w-64">
              <label htmlFor={searchId} className="sr-only">
                Rechercher dans le tableau
              </label>
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder={searchConfig?.placeholder ?? "Rechercher…"}
                className={cn("pl-8 pointer-coarse:h-11", query && "pr-11")}
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Effacer la recherche"
                  onClick={() => {
                    setQuery("");
                    setPage(1);
                  }}
                  className="absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:right-0 pointer-coarse:size-11"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </div>
          ) : null}
          {toolbar}
          {exportFileName ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exportCsv}
              disabled={loading || processed.length === 0}
              className="ml-auto pointer-coarse:h-11"
            >
              <Download aria-hidden /> Exporter en CSV
            </Button>
          ) : null}
        </div>
      ) : null}

      <ScrollFrame
        stickyStart={stickyFirstColumn}
        scrollProps={{
          // Zone défilante focalisable : le clavier peut faire défiler un tableau plus large que l'écran.
          role: "region",
          "aria-label": caption ? `${caption} (défilement horizontal possible)` : "Tableau (défilement horizontal possible)",
          tabIndex: 0,
          className:
            "relative max-h-[70vh] overflow-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
        }}
      >
        <table className="w-full border-collapse text-sm tabular-nums" aria-busy={loading || undefined}>
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
            <tr>
              {columns.map((c, index) => {
                const sortable = c.sortable !== false;
                const active = sort?.key === c.key ? sort.direction : null;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    title={c.title}
                    aria-sort={sortable ? (active === "asc" ? "ascending" : active === "desc" ? "descending" : "none") : undefined}
                    style={c.width ? { width: c.width } : undefined}
                    className={cn(
                      "px-3 py-2 type-caption font-medium whitespace-nowrap text-muted-foreground",
                      c.numeric ? "text-right" : "text-left",
                      mobileClass(c),
                      stickyCell(index),
                      stickyFirstColumn && index === 0 && "z-20 bg-card",
                    )}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(c)}
                        className={cn(
                          "-my-2 inline-flex items-center gap-1 rounded-sm py-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
                          c.numeric && "flex-row-reverse",
                          active && "text-foreground",
                        )}
                      >
                        {c.header}
                        {active === "asc" ? (
                          <ArrowUp className="size-3" aria-hidden />
                        ) : active === "desc" ? (
                          <ArrowDown className="size-3" aria-hidden />
                        ) : (
                          <ChevronsUpDown className="size-3 opacity-50" aria-hidden />
                        )}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <tr key={i} className="border-t border-border bg-card">
                  {columns.map((c) => (
                    <td key={c.key} className={cn(cellBase, mobileClass(c))}>
                      <Skeleton className={cn("h-4", c.numeric ? "ml-auto w-12" : "w-3/4")} />
                    </td>
                  ))}
                </tr>
              ))
            ) : visible.length === 0 ? (
              <tr className="border-t border-border">
                <td colSpan={colCount} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  {query.trim() ? (
                    <div className="flex flex-col items-center gap-2">
                      <SearchX className="size-5" aria-hidden />
                      <p>Aucun résultat pour « {query.trim()} ».</p>
                      <button
                        type="button"
                        onClick={() => {
                          setQuery("");
                          setPage(1);
                        }}
                        className="rounded-md px-2 py-1 text-xs font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11"
                      >
                        Effacer la recherche
                      </button>
                    </div>
                  ) : (
                    emptyLabel
                  )}
                </td>
              </tr>
            ) : (
              visible.map((row) => (
                <tr
                  key={getRowId(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={onRowClick ? (e) => onRowKey(e, row) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={cn(
                    "border-t border-border bg-card transition-colors motion-reduce:transition-none",
                    onRowClick && "cursor-pointer outline-none hover:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))] focus-visible:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset",
                  )}
                >
                  {columns.map((c, index) => (
                    <td
                      key={c.key}
                      className={cn(cellBase, c.numeric && "text-right tabular-nums", mobileClass(c), c.className, stickyCell(index))}
                    >
                      {stickyFirstColumn && index === 0 ? (
                        // Sur téléphone, la colonne figée ne doit pas recouvrir tout le tableau.
                        <div className="min-w-36 max-md:max-w-[45vw] max-md:wrap-anywhere">{c.render ? c.render(row) : defaultCell(c.accessor(row))}</div>
                      ) : c.render ? (
                        c.render(row)
                      ) : (
                        defaultCell(c.accessor(row))
                      )}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </ScrollFrame>

      {!loading && processed.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 type-caption text-muted-foreground">
          <p aria-live="polite" className="tabular-nums">
            {nf.format(info.start + 1)}–{nf.format(info.end)} sur {nf.format(info.total)}
          </p>
          {paginated ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5">
                Lignes par page
                <NativeSelect
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="h-7 w-auto pr-1 text-xs pointer-coarse:h-11"
                >
                  {(PAGE_SIZES.includes(initialPageSize) ? PAGE_SIZES : [...PAGE_SIZES, initialPageSize].sort((a, b) => a - b)).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  className="pointer-coarse:size-11"
                  aria-label="Page précédente"
                  disabled={info.page <= 1}
                  onClick={() => setPage(info.page - 1)}
                >
                  <ChevronLeft aria-hidden />
                </Button>
                <span className="min-w-16 text-center tabular-nums" aria-live="polite">
                  {info.page} / {info.pageCount}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  className="pointer-coarse:size-11"
                  aria-label="Page suivante"
                  disabled={info.page >= info.pageCount}
                  onClick={() => setPage(info.page + 1)}
                >
                  <ChevronRight aria-hidden />
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
