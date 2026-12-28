"use client"

import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"

import { cn } from "@/lib/utils"

type HiddenEdges = { left: boolean; right: boolean }

/** Bords au-delà desquels du contenu reste caché (1 px de tolérance pour les arrondis de zoom). */
function hiddenEdges(
  { scrollLeft, clientWidth, scrollWidth }: { scrollLeft: number; clientWidth: number; scrollWidth: number },
  tolerance = 1
): HiddenEdges {
  return { left: scrollLeft > tolerance, right: scrollWidth - clientWidth - scrollLeft > tolerance }
}

/** Décalage horizontal à appliquer pour que l'élément soit visible, avec une marge de part et d'autre. */
function revealDelta(view: { left: number; right: number }, item: { left: number; right: number }, margin = 40): number {
  const start = item.left - margin - view.left
  const end = item.right + margin - view.right
  if (start < 0) return start
  // Un élément plus large que la zone reste calé sur son début.
  if (end > 0) return Math.max(0, Math.min(end, start))
  return 0
}

/** Masque de fondu limité aux bords qui cachent du contenu. */
function fadeMask({ left, right }: HiddenEdges): string | undefined {
  if (!left && !right) return undefined
  return `linear-gradient(to right, ${left ? "transparent, #000 2.5rem" : "#000, #000 0"}, ${
    right ? "#000 calc(100% - 2.5rem), transparent" : "#000 100%, #000"
  })`
}

/** Suit les bords cachés d'une zone défilante (défilement, taille de la zone et de son contenu). */
function useScrollEdges(ref: React.RefObject<HTMLElement | null>, onResize?: () => void) {
  const [edges, setEdges] = React.useState<HiddenEdges>({ left: false, right: false })
  const resizeRef = React.useRef(onResize)

  React.useEffect(() => {
    resizeRef.current = onResize
  })

  React.useEffect(() => {
    const box = ref.current
    if (!box) return
    const update = () => {
      const next = hiddenEdges(box)
      setEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next))
    }
    box.addEventListener("scroll", update, { passive: true })
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            resizeRef.current?.()
            update()
          })
    observer?.observe(box)
    if (box.firstElementChild) observer?.observe(box.firstElementChild)
    return () => {
      box.removeEventListener("scroll", update)
      observer?.disconnect()
    }
  }, [ref])

  return edges
}

const ACTIVE_ITEM =
  '[aria-selected="true"], [aria-current]:not([aria-current="false"]), [data-active]:not([data-active="false"]), [aria-checked="true"]:not([role="checkbox"]):not([role="switch"])'

/*
 * Aucune compensation horizontale hors du conteneur (une marge négative ferait défiler la page sur mobile) :
 * l'anneau de focus des éléments est donc dessiné vers l'intérieur pour ne pas être rogné aux extrémités.
 * Sur un fond plein « primary », il passe en contour clair, l'anneau y serait invisible.
 */
const INNER_FOCUS =
  "[&_*:focus-visible]:ring-inset [&_*:focus-visible]:-outline-offset-2 [&_.bg-primary:focus-visible]:outline-2 [&_.bg-primary:focus-visible]:outline-solid [&_.bg-primary:focus-visible]:-outline-offset-4 [&_.bg-primary:focus-visible]:outline-primary-foreground"

const ARROW =
  "absolute top-1/2 z-10 hidden size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-popover text-muted-foreground shadow-sm hover:text-foreground pointer-fine:inline-flex [&_svg]:size-4"

/**
 * Rangée à défilement horizontal sans barre visible : fondu sur le bord qui cache du contenu,
 * flèches à la souris, élément actif ramené dans la vue (sans faire défiler la page).
 * La molette verticale n'est volontairement pas convertie : survoler la rangée en lisant la page
 * ne doit pas retenir le défilement (Maj + molette et pavé tactile fonctionnent nativement).
 */
function ScrollRow({
  children,
  className,
  viewportClassName,
  contentClassName,
  arrows = true,
  ...props
}: React.ComponentProps<"div"> & {
  viewportClassName?: string
  /** Disposition des enfants (ex. « gap-2 items-center »). */
  contentClassName?: string
  /** Boutons de défilement à la souris. */
  arrows?: boolean
}) {
  const viewportRef = React.useRef<HTMLDivElement>(null)
  const activeRef = React.useRef<Element | null>(null)
  const widthRef = React.useRef(0)

  const reveal = React.useCallback((item: Element) => {
    const box = viewportRef.current
    if (!box || box.scrollWidth <= box.clientWidth) return
    box.scrollLeft += revealDelta(box.getBoundingClientRect(), item.getBoundingClientRect())
  }, [])

  const revealActive = React.useCallback(
    (force: boolean) => {
      const item = viewportRef.current?.querySelector(ACTIVE_ITEM) ?? null
      if (item && (force || item !== activeRef.current)) reveal(item)
      activeRef.current = item
    },
    [reveal]
  )

  const edges = useScrollEdges(viewportRef, () => {
    const width = viewportRef.current?.clientWidth ?? 0
    if (width !== widthRef.current) revealActive(true)
    widthRef.current = width
  })

  React.useEffect(() => {
    const box = viewportRef.current
    if (!box) return
    revealActive(true)
    const observer = new MutationObserver(() => revealActive(false))
    observer.observe(box, {
      subtree: true,
      childList: true,
      attributeFilter: ["aria-selected", "aria-current", "data-active", "aria-checked"],
    })
    return () => observer.disconnect()
  }, [revealActive])

  const scrollByPage = (direction: -1 | 1) => {
    const box = viewportRef.current
    if (!box) return
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    box.scrollBy({ left: direction * box.clientWidth * 0.75, behavior: reduced ? "auto" : "smooth" })
  }

  const mask = fadeMask(edges)

  return (
    <div data-slot="scroll-row" {...props} className={cn("relative flex max-w-full min-w-0 flex-col", className)}>
      <div
        ref={viewportRef}
        data-slot="scroll-row-viewport"
        className={cn("no-scrollbar -my-1 scroll-px-10 overflow-x-auto overflow-y-hidden py-1", INNER_FOCUS, viewportClassName)}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        onFocus={(event) => {
          if (event.target.matches(":focus-visible")) reveal(event.target)
        }}
      >
        {/* overflow-x-clip : les zones tactiles élargies (::after) des extrémités ne doivent pas créer un faux défilement. */}
        <div data-slot="scroll-row-content" className={cn("flex w-max min-w-full overflow-x-clip", contentClassName)}>
          {children}
        </div>
      </div>
      {arrows && edges.left && (
        <button type="button" tabIndex={-1} aria-label="Défiler à gauche" className={cn(ARROW, "left-0")} onMouseDown={(e) => e.preventDefault()} onClick={() => scrollByPage(-1)}>
          <ChevronLeftIcon aria-hidden />
        </button>
      )}
      {arrows && edges.right && (
        <button type="button" tabIndex={-1} aria-label="Défiler à droite" className={cn(ARROW, "right-0")} onMouseDown={(e) => e.preventDefault()} onClick={() => scrollByPage(1)}>
          <ChevronRightIcon aria-hidden />
        </button>
      )}
    </div>
  )
}

const EDGE_SHADE = "pointer-events-none absolute inset-y-px z-30 w-5 from-(--shadow-ambient) to-transparent"

/**
 * Cadre d'un tableau large : zone à défilement horizontal (barre fine) et ombre sur le bord où il reste des colonnes.
 * Les descendants peuvent réagir à `data-hidden-left` (groupe `group/frame`), par exemple une colonne figée.
 */
function ScrollFrame({
  scrollProps,
  stickyStart = false,
  children,
}: {
  scrollProps?: React.ComponentProps<"div">
  /** Première colonne figée : elle porte elle-même l'ombre de gauche. */
  stickyStart?: boolean
  children: React.ReactNode
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const edges = useScrollEdges(ref)
  return (
    <div
      data-slot="scroll-frame"
      data-hidden-left={edges.left || undefined}
      data-hidden-right={edges.right || undefined}
      className="group/frame relative w-full max-w-full min-w-0"
    >
      <div ref={ref} {...scrollProps} className={cn("max-w-full overflow-x-auto [scrollbar-width:thin]", scrollProps?.className)}>
        {children}
      </div>
      {edges.left && !stickyStart && <span aria-hidden className={cn(EDGE_SHADE, "left-px rounded-l-lg bg-linear-to-r")} />}
      {edges.right && <span aria-hidden className={cn(EDGE_SHADE, "right-px rounded-r-lg bg-linear-to-l")} />}
    </div>
  )
}

export { ScrollFrame, ScrollRow, fadeMask, hiddenEdges, revealDelta, useScrollEdges, type HiddenEdges }
