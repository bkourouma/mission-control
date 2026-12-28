"use client";

import { SlidersHorizontalIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Sheet, SheetBody, SheetClose, SheetContent, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

// Volontairement role="group" et non role="toolbar" : ce dernier impose la navigation aux flèches,
// ce qui casserait la saisie dans les champs de recherche et les listes déroulantes.

const TOUCH = "pointer-coarse:[&_:is(a,[data-slot=button])]:min-h-11 pointer-coarse:[&_:is(a,[data-slot=button])]:min-w-11";
const ROW = "items-center gap-2 *:shrink-0";

/** Rangée de commandes liées. `scroll` : une seule ligne qui défile au lieu du retour à la ligne. */
export function Toolbar({
  label,
  scroll = false,
  className,
  children,
}: {
  /** Nom du groupe pour les lecteurs d'écran (ex. « Actions sur la sélection »). */
  label: string;
  scroll?: boolean;
  className?: string;
  children: ReactNode;
}) {
  if (scroll) {
    return (
      <ScrollRow role="group" aria-label={label} className={cn(TOUCH, className)} contentClassName={ROW}>
        {children}
      </ScrollRow>
    );
  }
  return (
    <div role="group" aria-label={label} className={cn("flex min-w-0 flex-wrap items-center gap-2", TOUCH, className)}>
      {children}
    </div>
  );
}

/**
 * Barre de recherche, filtres et actions d'une liste. Chaque zone est facultative ; le tout tient sur une ligne
 * quand la place le permet, les filtres défilant horizontalement (ou passant à la ligne avec `wrap`).
 *
 * Avec `collapsible`, sous la largeur « lg » les filtres passent dans un panneau ouvert par « Filtres (n) ».
 * Les filtres doivent alors être CONTRÔLÉS par l'appelant (value + onChange, ou URL) : ils sont démontés de la barre
 * tant que le panneau est ouvert (jamais deux exemplaires à la fois), un état interne serait perdu.
 */
export function FilterBar({
  search,
  filters,
  actions,
  collapsible = false,
  wrap = false,
  searchFullWidth = false,
  activeCount = 0,
  label = "Recherche et filtres",
  className,
}: {
  /** Champ de recherche (lui donner un libellé accessible). */
  search?: ReactNode;
  filters?: ReactNode;
  actions?: ReactNode;
  /** Sous « lg », range les filtres derrière un bouton. */
  collapsible?: boolean;
  /** Les filtres passent à la ligne au lieu de défiler. */
  wrap?: boolean;
  /** Sur téléphone (sous « sm »), la recherche prend toute la largeur. */
  searchFullWidth?: boolean;
  /** Nombre de filtres actifs, affiché sur le bouton. */
  activeCount?: number;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  // Reste vrai pendant l'animation de fermeture : la barre ne reprend les filtres qu'une fois le panneau retiré.
  const [inSheet, setInSheet] = useState(false);
  const collapsed = collapsible && Boolean(filters);

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const close = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, [open]);

  return (
    <div role="group" aria-label={label} className={cn("flex min-w-0 flex-wrap items-center gap-2", TOUCH, className)}>
      {search && (
        <div
          role="search"
          className={cn(
            "min-w-0 pointer-coarse:[&_input]:min-h-11",
            collapsed
              ? "flex-1 basis-40 lg:w-64 lg:flex-none"
              : filters
                ? "basis-full sm:w-64 sm:basis-auto"
                : "basis-full sm:max-w-xs sm:flex-1 sm:basis-56",
            searchFullWidth && "max-sm:basis-full",
          )}
        >
          {search}
        </div>
      )}
      {collapsed && (
        <Sheet
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (next) setInSheet(true);
          }}
          onOpenChangeComplete={(next) => {
            if (!next) setInSheet(false);
          }}
        >
          <SheetTrigger render={<Button type="button" variant="outline" className="lg:hidden" />}>
            <SlidersHorizontalIcon aria-hidden />
            {activeCount > 0 ? `Filtres (${activeCount})` : "Filtres"}
          </SheetTrigger>
          <SheetContent side="right" responsive>
            <SheetHeader>
              <SheetTitle>Filtres</SheetTitle>
            </SheetHeader>
            <SheetBody className={cn("flex flex-col gap-3", TOUCH)}>{filters}</SheetBody>
            <SheetFooter>
              <SheetClose render={<Button type="button" className="pointer-coarse:min-h-11" />}>Terminé</SheetClose>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      )}
      {filters &&
        !inSheet &&
        (wrap ? (
          <div className={cn("flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2 *:max-w-full sm:basis-48", collapsed && "max-lg:hidden")}>
            {filters}
          </div>
        ) : (
          <ScrollRow className={cn("flex-1 basis-full sm:basis-48", collapsed && "max-lg:hidden")} contentClassName={ROW}>
            {filters}
          </ScrollRow>
        ))}
      {actions && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
  );
}
