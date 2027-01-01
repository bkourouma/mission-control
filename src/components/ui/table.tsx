import * as React from "react"

import { ScrollFrame } from "@/components/ui/scroll-row"
import { cn } from "@/lib/utils"

/*
 * Les rôles ARIA sont écrits en clair : en version cartes, `display: block`
 * ferait perdre la sémantique du tableau aux lecteurs d'écran.
 */

/** Colonne figée (activée par `stickyFirstColumn`) ; annulée en version cartes. */
const stickyColumn =
  "group-data-[first=true]/table:first:sticky group-data-[first=true]/table:first:left-0 group-data-[first=true]/table:first:shadow-[inset_-1px_0_0_var(--border)] group-data-[hidden-left=true]/frame:group-data-[first=true]/table:first:shadow-[inset_-1px_0_0_var(--border),6px_0_8px_-6px_var(--shadow-ambient)] group-data-[cards=true]/table:max-md:first:static group-data-[cards=true]/table:max-md:first:shadow-none"

function Table({
  className,
  containerClassName,
  density = "comfortable",
  mobileCards = false,
  stickyHeader = false,
  zebra = true,
  stickyFirstColumn = false,
  scrollLabel,
  ...props
}: React.ComponentProps<"table"> & {
  containerClassName?: string
  density?: "comfortable" | "compact"
  /** Sous 768 px, chaque ligne devient une carte. */
  mobileCards?: boolean
  /** Hauteur limitée (70dvh) et en-tête qui reste visible. */
  stickyHeader?: boolean
  zebra?: boolean
  /** La première colonne reste visible pendant le défilement horizontal. */
  stickyFirstColumn?: boolean
  /** Nom de la zone défilante ; la rend accessible au clavier. */
  scrollLabel?: string
}) {
  const focusable = scrollLabel !== undefined || stickyHeader
  return (
    <ScrollFrame
      stickyStart={stickyFirstColumn}
      scrollProps={{
        "data-slot": "table-container",
        role: focusable ? "region" : undefined,
        "aria-label": focusable ? (scrollLabel ?? "Tableau") : undefined,
        tabIndex: focusable ? 0 : undefined,
        className: cn(
          "relative w-full overflow-x-auto rounded-lg border bg-card",
          stickyHeader && "max-h-[70dvh] overflow-y-auto",
          mobileCards && "max-md:overflow-visible max-md:border-0 max-md:bg-transparent",
          mobileCards && stickyHeader && "max-md:max-h-none",
          containerClassName
        ),
      } as React.ComponentProps<"div">}
    >
      <table
        role="table"
        data-slot="table"
        data-density={density}
        data-cards={mobileCards}
        data-sticky={stickyHeader}
        data-zebra={zebra}
        data-first={stickyFirstColumn}
        className={cn(
          "group/table w-full caption-bottom border-collapse text-sm tabular-nums",
          mobileCards && "max-md:block",
          className
        )}
        {...props}
      />
    </ScrollFrame>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      role="rowgroup"
      data-slot="table-header"
      // Masqué à l'écran en version cartes, mais toujours lu.
      className={cn("group-data-[cards=true]/table:max-md:sr-only", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      role="rowgroup"
      data-slot="table-body"
      className={cn(
        "group-data-[cards=true]/table:max-md:flex group-data-[cards=true]/table:max-md:flex-col group-data-[cards=true]/table:max-md:gap-2 [&>tr:last-child]:border-b-0 group-data-[zebra=true]/table:[&>tr:nth-child(even)]:bg-[color-mix(in_oklab,var(--muted)_40%,var(--card))] [&>tr:hover]:bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))] [&>tr[data-state=selected]]:bg-accent",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      role="row"
      data-slot="table-row"
      className={cn(
        "border-b transition-colors duration-150 ease-out motion-reduce:transition-none group-data-[first=true]/table:bg-card group-data-[cards=true]/table:max-md:block group-data-[cards=true]/table:max-md:rounded-lg group-data-[cards=true]/table:max-md:border group-data-[cards=true]/table:max-md:bg-card group-data-[cards=true]/table:max-md:py-1",
        className
      )}
      {...props}
    />
  )
}

function TableHead({
  className,
  numeric = false,
  scope = "col",
  ...props
}: React.ComponentProps<"th"> & { numeric?: boolean }) {
  return (
    <th
      role={scope === "row" ? "rowheader" : "columnheader"}
      scope={scope}
      data-slot="table-head"
      className={cn(
        "h-10 px-3 text-left align-middle type-caption font-medium whitespace-nowrap text-muted-foreground group-data-[density=compact]/table:h-8 group-data-[density=compact]/table:px-2 group-data-[sticky=true]/table:sticky group-data-[sticky=true]/table:top-0 group-data-[sticky=true]/table:z-10 group-data-[sticky=true]/table:bg-card group-data-[sticky=true]/table:shadow-[inset_0_-1px_0_var(--border)]",
        numeric && "text-right",
        stickyColumn,
        "group-data-[first=true]/table:first:z-20 group-data-[first=true]/table:first:bg-card",
        className
      )}
      {...props}
    />
  )
}

function TableCell({
  className,
  numeric = false,
  label,
  ...props
}: React.ComponentProps<"td"> & {
  numeric?: boolean
  /** Intitulé affiché devant la valeur en version cartes. */
  label?: string
}) {
  return (
    <td
      role="cell"
      data-slot="table-cell"
      data-label={label}
      className={cn(
        "px-3 py-2.5 pointer-coarse:h-11 align-middle group-data-[density=compact]/table:px-2 group-data-[density=compact]/table:py-1.5 group-data-[cards=true]/table:max-md:flex group-data-[cards=true]/table:max-md:h-auto group-data-[cards=true]/table:max-md:min-h-9 group-data-[cards=true]/table:max-md:flex-wrap group-data-[cards=true]/table:max-md:items-center group-data-[cards=true]/table:max-md:justify-between group-data-[cards=true]/table:max-md:gap-x-3 group-data-[cards=true]/table:max-md:px-3 group-data-[cards=true]/table:max-md:py-1.5 group-data-[cards=true]/table:max-md:wrap-anywhere group-data-[cards=true]/table:max-md:data-label:before:content-[attr(data-label)] group-data-[cards=true]/table:max-md:data-label:before:type-caption group-data-[cards=true]/table:max-md:data-label:before:text-muted-foreground",
        numeric && "text-right tabular-nums",
        stickyColumn,
        "group-data-[first=true]/table:first:z-1 group-data-[first=true]/table:first:bg-inherit",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({ className, ...props }: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn(
        "px-3 py-2 text-left type-caption text-muted-foreground group-data-[cards=true]/table:max-md:block",
        className
      )}
      {...props}
    />
  )
}

export { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow }
