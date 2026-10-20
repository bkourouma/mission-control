"use client";

/**
 * Onglets accessibles (modèle WAI-ARIA : flèches gauche/droite, Début, Fin ; un seul onglet dans l'ordre de tabulation).
 * Le panneau est fourni par l'appelant avec `tabPanelProps(base, value)`.
 * `base` vient de `useTabIds()` ; `tabId` et `panelId` relient chaque onglet à son panneau.
 */
import { useId, useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export interface TabItem<V extends string> {
  value: V;
  label: string;
  /** Compteur facultatif affiché à côté du libellé. */
  badge?: string;
}

export function useTabIds() {
  return useId().replace(/:/g, "");
}

export const tabId = (base: string, value: string) => `${base}-tab-${value}`;
export const panelId = (base: string, value: string) => `${base}-panel-${value}`;

export function Tabs<V extends string>({
  base,
  label,
  items,
  value,
  onChange,
  className,
}: {
  base: string;
  label: string;
  items: TabItem<V>[];
  value: V;
  onChange: (value: V) => void;
  className?: string;
}) {
  const refs = useRef(new Map<V, HTMLButtonElement>());

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const index = items.findIndex((i) => i.value === value);
    let next = index;
    if (e.key === "ArrowRight") next = (index + 1) % items.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    const target = items[next].value;
    onChange(target);
    refs.current.get(target)?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              if (el) refs.current.set(item.value, el);
              else refs.current.delete(item.value);
            }}
            id={tabId(base, item.value)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId(base, item.value)}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.value)}
            className={cn(
              "shrink-0 rounded-md px-3 py-1.5 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:py-2.5",
              active && "bg-card font-medium text-foreground shadow-sm",
            )}
          >
            {item.label}
            {item.badge ? <span className="ml-1.5 tabular-nums text-muted-foreground">{item.badge}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Propriétés du panneau associé à un onglet. */
export function tabPanelProps(base: string, value: string) {
  return { role: "tabpanel" as const, id: panelId(base, value), "aria-labelledby": tabId(base, value), tabIndex: 0 };
}
