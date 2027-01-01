"use client";

/** Éléments partagés des tableaux Backlinks : lien externe sûr, pagination, erreur, en-tête triable. */
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table } from "@/components/ui/table";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import type { SortOrder } from "@/lib/seo/backlinks/types";
import { cn } from "@/lib/utils";
import { pageCount, rangeLabel } from "./table-logic";

/** Lien externe : seulement si l'adresse est http(s) ; sinon simple texte. Le contenu est toujours du texte. */
export function SafeLink({ href, children, className, title }: { href: string | null | undefined; children: ReactNode; className?: string; title?: string }) {
  const safe = safeHttpUrl(href);
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer nofollow"
      title={title}
      className={cn("underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none", className)}
    >
      {children}
      <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
    </a>
  );
}

/** Page courante liée à une clé : tout changement de clé (relevé, recherche, tri, filtre) ramène à la page 1. */
export function usePageForKey(key: string): [number, (page: number) => void] {
  const [state, setState] = useState<{ key: string; page: number }>({ key, page: 1 });
  const page = state.key === key ? state.page : 1;
  return [page, (next: number) => setState({ key, page: Math.max(1, next) })];
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
      <p className="min-w-0">{message}</p>
      {onRetry ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden /> Réessayer
        </Button>
      ) : null}
    </div>
  );
}

export function Pager({
  total,
  page,
  pageSize,
  shown,
  onPage,
  disabled,
}: {
  total: number;
  page: number;
  pageSize: number;
  shown: number;
  onPage: (page: number) => void;
  disabled?: boolean;
}) {
  const count = pageCount(total, pageSize);
  const label = rangeLabel(total, page, pageSize, shown);
  if (total <= 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
      <p aria-live="polite" className="tabular-nums">
        {label}
      </p>
      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" size="icon-sm" aria-label="Page précédente" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden />
        </Button>
        <span className="min-w-16 text-center tabular-nums">
          {page} / {count}
        </span>
        <Button type="button" variant="outline" size="icon-sm" aria-label="Page suivante" disabled={disabled || page >= count} onClick={() => onPage(page + 1)}>
          <ChevronRight aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** En-tête de colonne : triable (bouton) ou simple texte. */
export function Th({
  children,
  numeric,
  active,
  order,
  onSort,
  className,
  title,
}: {
  children: ReactNode;
  numeric?: boolean;
  active?: boolean;
  order?: SortOrder;
  onSort?: () => void;
  className?: string;
  /** Explication courte affichée au survol de l'en-tête. */
  title?: string;
}) {
  return (
    <th
      scope="col"
      title={title}
      aria-sort={onSort ? (active ? (order === "asc" ? "ascending" : "descending") : "none") : undefined}
      className={cn("px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground", numeric ? "text-right" : "text-left", className)}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "-my-2 inline-flex items-center gap-1 rounded-sm py-2 outline-none pointer-coarse:min-h-11 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
            numeric && "flex-row-reverse",
            active && "text-foreground",
          )}
        >
          {children}
          {active ? order === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : <ChevronsUpDown className="size-3 opacity-50" aria-hidden />}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

/** Lignes de chargement d'un tableau. */
export function SkeletonRows({ cols, rows = 6 }: { cols: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i} className="border-t border-border">
          {Array.from({ length: cols }, (_, j) => (
            <td key={j} className="px-3 py-2.5">
              <Skeleton className="h-4 w-3/4" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Colonne secondaire : masquée sur téléphone (à poser sur l'en-tête et la cellule). */
export const HIDE_ON_MOBILE = "max-md:hidden";

/** La première colonne reste visible pendant le défilement ; sur téléphone elle ne recouvre pas tout le tableau. */
const FIRST_COLUMN =
  "[&_tr>:first-child:not([colspan])]:sticky [&_tr>:first-child:not([colspan])]:left-0 [&_tr>:first-child:not([colspan])]:z-1 [&_tr>:first-child:not([colspan])]:bg-card [&_tr>:first-child:not([colspan])]:shadow-[inset_-1px_0_0_var(--border)] max-md:[&_tr>td:first-child:not([colspan])]:max-w-[45vw] max-md:[&_tr>td:first-child:not([colspan])]:min-w-36 max-md:[&_tr>td:first-child:not([colspan])]:wrap-anywhere";

/** Largeur plancher de la première colonne (min-width est ignoré sur une cellule : un bloc vide de 9,5 rem l'impose). */
const FIRST_COLUMN_FLOOR = "[&_tr>td:first-child:not([colspan])]:after:block [&_tr>td:first-child:not([colspan])]:after:w-38 [&_tr>td:first-child:not([colspan])]:after:content-['']";

/** Sur ordinateur, la dernière colonne (action) reste visible sans défilement. */
const LAST_COLUMN =
  "lg:[&_tr>:last-child:not([colspan])]:sticky lg:[&_tr>:last-child:not([colspan])]:right-0 lg:[&_tr>:last-child:not([colspan])]:z-1 lg:[&_tr>:last-child:not([colspan])]:bg-card lg:[&_tr>:last-child:not([colspan])]:shadow-[inset_1px_0_0_var(--border)]";

/** Cadre d'un tableau large : première colonne figée, défilement au clavier. `minWidth` s'écrit avec le préfixe `md:`. */
export function TableFrame({ caption, minWidth = "md:min-w-[40rem]", busy, stickyAction, children }: { caption: string; minWidth?: string; busy?: boolean; stickyAction?: boolean; children: ReactNode }) {
  return (
    <Table stickyFirstColumn zebra={false} scrollLabel={caption} className={cn(FIRST_COLUMN, FIRST_COLUMN_FLOOR, stickyAction && LAST_COLUMN, minWidth)} aria-busy={busy || undefined}>
      <caption className="sr-only">{caption}</caption>
      {children}
    </Table>
  );
}

export const EMPTY_CELL = <span className="text-muted-foreground">—</span>;
