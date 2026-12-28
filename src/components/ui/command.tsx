"use client"

import * as React from "react"
import { SearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type CommandItem = {
  id: string
  label: string
  group?: string
  keywords?: string[]
  icon?: React.ReactNode
  shortcut?: string
  disabled?: boolean
  onSelect?: () => void
}

/** Minuscules, sans accents, apostrophes et ligatures unifiées. */
function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/\s+/g, " ")
    .trim()
}

/** Chaque mot saisi doit se trouver dans le libellé, le groupe ou les mots-clés. */
function filterCommandItems<T extends Pick<CommandItem, "label" | "group" | "keywords">>(
  items: readonly T[],
  query: string
): T[] {
  const words = normalizeSearch(query).split(" ").filter(Boolean)
  if (words.length === 0) return [...items]
  return items.filter((item) => {
    const text = normalizeSearch(
      [item.label, item.group ?? "", ...(item.keywords ?? [])].join(" ")
    )
    return words.every((word) => text.includes(word))
  })
}

/** Regroupe en gardant l'ordre de première apparition des groupes. */
function groupCommandItems<T extends Pick<CommandItem, "group">>(
  items: readonly T[]
): Array<{ group: string; items: T[] }> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = item.group ?? ""
    const list = groups.get(key)
    if (list) list.push(item)
    else groups.set(key, [item])
  }
  return Array.from(groups, ([group, list]) => ({ group, items: list }))
}

/** Élément suivant ou précédent, en boucle. */
function moveActiveId(ids: readonly string[], current: string | null, step: 1 | -1) {
  if (ids.length === 0) return null
  const index = current === null ? -1 : ids.indexOf(current)
  if (index === -1) return step === 1 ? ids[0] : ids[ids.length - 1]
  return ids[(index + step + ids.length) % ids.length]
}

type CommandProps = {
  items: readonly CommandItem[]
  /** Nom accessible du champ de recherche. */
  label?: string
  placeholder?: string
  emptyMessage?: React.ReactNode
  /** Saisie contrôlée (recherche côté serveur, par exemple). */
  query?: string
  onQueryChange?: (query: string) => void
  /** `false` quand les éléments sont déjà filtrés par l'appelant. */
  filter?: boolean
  /** Affiche « Recherche en cours… » à la place de l'état vide. */
  loading?: boolean
  /** Appelé après le `onSelect` de l'élément. */
  onSelect?: (item: CommandItem) => void
  /** `false` : la touche Échap n'efface pas la saisie (elle ferme le dialogue). */
  escapeClearsQuery?: boolean
  inputRef?: React.Ref<HTMLInputElement>
  autoFocus?: boolean
  /** Élément placé à droite du champ (bouton de fermeture, par exemple). */
  inputAddon?: React.ReactNode
  className?: string
  listClassName?: string
}

function Command({
  items,
  label = "Rechercher",
  placeholder = "Rechercher…",
  emptyMessage = "Aucun résultat.",
  query: queryProp,
  onQueryChange,
  filter = true,
  loading = false,
  onSelect,
  escapeClearsQuery = true,
  inputRef,
  autoFocus,
  inputAddon,
  className,
  listClassName,
}: CommandProps) {
  const baseId = React.useId()
  const listId = `${baseId}-list`
  const listRef = React.useRef<HTMLDivElement>(null)
  const [innerQuery, setInnerQuery] = React.useState("")
  const [highlighted, setHighlighted] = React.useState<string | null>(null)
  const query = queryProp ?? innerQuery

  const groups = groupCommandItems(filter ? filterCommandItems(items, query) : items)
  const visible = groups.flatMap((g) => g.items)
  const enabledIds = visible.filter((item) => !item.disabled).map((item) => item.id)
  const activeId =
    highlighted !== null && enabledIds.includes(highlighted)
      ? highlighted
      : (enabledIds[0] ?? null)

  const domIds = new Map(visible.map((item, index) => [item.id, `${baseId}-option-${index}`]))
  const activeDomId = activeId === null ? undefined : domIds.get(activeId)

  React.useEffect(() => {
    if (!activeDomId) return
    listRef.current
      ?.querySelector(`[id="${activeDomId}"]`)
      ?.scrollIntoView({ block: "nearest" })
  }, [activeDomId])

  function setQuery(next: string) {
    setHighlighted(null)
    setInnerQuery(next)
    onQueryChange?.(next)
  }

  function select(item: CommandItem) {
    if (item.disabled) return
    item.onSelect?.()
    onSelect?.(item)
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setHighlighted(moveActiveId(enabledIds, activeId, event.key === "ArrowDown" ? 1 : -1))
    } else if (event.key === "Enter") {
      event.preventDefault()
      const item = visible.find((entry) => entry.id === activeId)
      if (item) select(item)
    } else if (event.key === "Escape" && escapeClearsQuery && query !== "") {
      event.preventDefault()
      event.stopPropagation()
      setQuery("")
    }
  }

  return (
    <div data-slot="command" className={cn("flex min-h-0 flex-col text-popover-foreground", className)}>
      <div className="flex items-center gap-2 border-b px-3 py-1">
        <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <Input
          ref={inputRef}
          autoFocus={autoFocus}
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeDomId}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder={placeholder}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          className="h-10 pointer-coarse:h-11 border-0 bg-transparent px-0 focus-visible:ring-0 dark:bg-transparent"
        />
        {inputAddon}
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={label}
        className={cn(
          "max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain",
          visible.length > 0 && "p-1",
          listClassName
        )}
      >
        {groups.map(({ group, items: groupItems }, groupIndex) => {
          const headingId = `${baseId}-group-${groupIndex}`
          return (
            <div
              key={group}
              role="group"
              aria-labelledby={group ? headingId : undefined}
            >
              {group && (
                <div
                  id={headingId}
                  role="presentation"
                  className="px-2 pt-2 pb-1 type-caption font-medium text-muted-foreground"
                >
                  {group}
                </div>
              )}
              {groupItems.map((item) => (
                <div
                  key={item.id}
                  id={domIds.get(item.id)}
                  role="option"
                  aria-selected={item.id === activeId}
                  aria-disabled={item.disabled || undefined}
                  className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm select-none aria-selected:bg-accent aria-selected:text-accent-foreground aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
                  onPointerMove={() => {
                    if (!item.disabled) setHighlighted(item.id)
                  }}
                  // Le focus reste dans le champ de recherche.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(item)}
                >
                  {item.icon && <span aria-hidden className="text-muted-foreground">{item.icon}</span>}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.shortcut && (
                    <kbd className="font-sans text-xs tracking-wide text-muted-foreground pointer-coarse:hidden">
                      {item.shortcut}
                    </kbd>
                  )}
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <div role="status">
        {visible.length === 0 ? (
          <p className="px-3 py-6 text-center type-body text-muted-foreground">
            {loading ? "Recherche en cours…" : emptyMessage}
          </p>
        ) : (
          <span className="sr-only">
            {visible.length === 1 ? "1 résultat" : `${visible.length} résultats`}
          </span>
        )}
      </div>
    </div>
  )
}

type CommandDialogProps = Omit<
  CommandProps,
  "inputRef" | "autoFocus" | "inputAddon" | "escapeClearsQuery"
> & {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  description?: string
}

/** Palette dans un dialogue : se ferme à la sélection, avec Échap ou « Fermer ». */
function CommandDialog({
  open,
  onOpenChange,
  title = "Palette de commandes",
  description = "Tapez pour filtrer, flèches pour choisir, Entrée pour valider.",
  className,
  onSelect,
  items,
  ...props
}: CommandDialogProps) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogContent
        showCloseButton={false}
        initialFocus={inputRef}
        className="top-[max(1rem,env(safe-area-inset-top))] flex translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:top-[15dvh] sm:max-h-[70dvh] sm:max-w-lg"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <Command
          {...props}
          items={items.map((item) => ({
            ...item,
            // Fermer avant d'agir : l'action peut ouvrir une autre fenêtre.
            onSelect: () => {
              onOpenChange(false)
              item.onSelect?.()
            },
          }))}
          onSelect={onSelect}
          inputRef={inputRef}
          escapeClearsQuery={false}
          className={className}
          inputAddon={
            <Button
              variant="ghost"
              size="sm"
              className="pointer-coarse:h-11"
              onClick={() => onOpenChange(false)}
            >
              Fermer
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  )
}

export {
  Command,
  CommandDialog,
  filterCommandItems,
  groupCommandItems,
  moveActiveId,
  normalizeSearch,
  type CommandDialogProps,
  type CommandItem,
  type CommandProps,
}
