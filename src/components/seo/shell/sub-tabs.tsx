"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { revealDelta, ScrollRow } from "@/components/ui/scroll-row";
import { cn } from "@/lib/utils";

export interface SubTab {
  id: string;
  label: string;
  href: string;
}

/**
 * Sous-onglets d'une section : de vrais liens (une route par onglet), `aria-current` sur l'onglet actif.
 * Même apparence que `Tabs` du kit ; `ScrollRow` gère le débordement et ramène l'onglet actif dans la vue.
 */
export function SubTabs({ label, tabs, active }: { label: string; tabs: readonly SubTab[]; active: string | null }) {
  const ref = useRef<HTMLElement>(null);

  // `ScrollRow` ramène l'onglet actif à l'arrivée et quand la largeur change, pas quand les polices élargissent les libellés.
  useEffect(() => {
    let cancelled = false;
    document.fonts?.ready.then(() => {
      const box = ref.current?.querySelector<HTMLElement>('[data-slot="scroll-row-viewport"]');
      const item = box?.querySelector('[aria-current="page"]');
      if (cancelled || !box || !item) return;
      box.scrollLeft += revealDelta(box.getBoundingClientRect(), item.getBoundingClientRect());
    });
    return () => {
      cancelled = true;
    };
  }, [active]);

  return (
    <nav ref={ref} aria-label={label} className="min-w-0">
      <ScrollRow>
        <ul className="flex grow gap-1 rounded-lg bg-muted/60 p-1">
          {tabs.map((t) => {
            const isActive = t.id === active;
            return (
              <li key={t.id} className="flex shrink-0">
                <Link
                  href={t.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center rounded-md border border-transparent px-2.5 py-1.5 text-[0.8125rem] whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11",
                    isActive && "border-border-strong bg-surface-raised font-medium text-foreground shadow-xs dark:bg-accent",
                  )}
                >
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </ScrollRow>
    </nav>
  );
}
