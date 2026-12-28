"use client";

/**
 * Rangée « Trier par » au-dessus d'un DataTable trop large : les en-têtes triables hors champ restent accessibles
 * sans faire défiler le tableau (même principe que la page Contenus).
 *
 * Le tri reste celui du DataTable (état interne) : la rangée lit le sens dans `aria-sort` et actionne le bouton
 * d'en-tête correspondant. Aucun second état : mêmes valeurs par défaut, même retour en première page.
 */
import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ScrollRow } from "@/components/ui/scroll-row";

export interface SortChoice {
  /** Rang de la colonne dans l'en-tête du tableau. */
  index: number;
  label: string;
  direction: "asc" | "desc" | null;
}

/** Ce qu'il faut d'une cellule d'en-tête (le vrai `th` convient ; un objet simple suffit aux tests). */
export interface HeaderCell {
  textContent: string | null;
  getAttribute(name: string): string | null;
  querySelector(selector: string): unknown;
  /** Zéro quand la colonne est masquée (téléphone). */
  offsetWidth: number;
}

/** Colonnes triables et affichées, avec le sens du tri en cours. */
export function readSortChoices(headers: ArrayLike<HeaderCell>): SortChoice[] {
  return Array.from(headers).flatMap((th, index) => {
    if (!th.querySelector("button") || th.offsetWidth === 0) return [];
    const sort = th.getAttribute("aria-sort");
    return [{ index, label: (th.textContent ?? "").trim(), direction: sort === "ascending" ? "asc" : sort === "descending" ? "desc" : null }];
  });
}

const headersOf = (root: HTMLElement) => root.querySelectorAll<HTMLTableCellElement>("table thead th");

/** `children` : un seul DataTable. La rangée n'apparaît que si son tableau dépasse la largeur disponible. */
export function TableSortRow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [choices, setChoices] = useState<SortChoice[]>([]);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const read = () => {
      const table = root.querySelector("table");
      const box = table?.parentElement;
      const overflows = !!box && box.scrollWidth > box.clientWidth + 1;
      const next = overflows ? readSortChoices(headersOf(root)) : [];
      setChoices((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    const sizes = new ResizeObserver(read);
    const watch = () => {
      sizes.observe(root);
      const table = root.querySelector("table");
      if (table) sizes.observe(table);
    };
    const content = new MutationObserver(() => {
      watch();
      read();
    });
    content.observe(root, { subtree: true, childList: true, attributeFilter: ["aria-sort"] });
    watch();
    return () => {
      sizes.disconnect();
      content.disconnect();
    };
  }, []);

  return (
    <div ref={ref} className="min-w-0 space-y-2">
      {choices.length > 0 ? (
        <div role="group" aria-label="Trier le tableau" className="flex min-w-0 items-center gap-2 lg:items-start">
          {/* Hors de la zone défilante : le libellé reste lisible quand la rangée s'ouvre sur la colonne triée. */}
          <span className="shrink-0 text-xs text-muted-foreground lg:leading-7">Trier par :</span>
          <ScrollRow className="flex-1" contentClassName="gap-2 items-center lg:w-full lg:flex-wrap">
            {choices.map((c) => (
              <Button
                key={c.index}
                type="button"
                size="sm"
                variant={c.direction ? "secondary" : "outline"}
                aria-current={c.direction ? "true" : undefined}
                className="shrink-0 pointer-coarse:min-h-11"
                onClick={() => {
                  const root = ref.current;
                  if (root) headersOf(root)[c.index]?.querySelector("button")?.click();
                }}
              >
                {c.label}
                {c.direction === "asc" ? <ArrowUp aria-label="croissant" /> : c.direction === "desc" ? <ArrowDown aria-label="décroissant" /> : null}
              </Button>
            ))}
          </ScrollRow>
        </div>
      ) : null}
      {children}
    </div>
  );
}
