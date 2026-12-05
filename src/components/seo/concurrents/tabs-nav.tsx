"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { concurrentsHref, type ConcurrentView, type ConcurrentsParams } from "./params";

const TABS: ReadonlyArray<{ id: ConcurrentView; label: string }> = [
  { id: "comparaison", label: "Comparaison" },
  { id: "decouverte", label: "Découverte" },
  { id: "variations", label: "Variations" },
  { id: "domaine", label: "Vue d'un domaine" },
  { id: "ecart", label: "Écart de mots-clés" },
  { id: "historique", label: "Historique" },
  { id: "pages", label: "Nouvelles pages" },
];

/** Sous-onglets de l'écran Concurrents : de vrais liens, défilants sur téléphone (même style que PositionsTabs). */
export function ConcurrentsTabsNav({ siteId, state }: { siteId: string; state: ConcurrentsParams }) {
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [state.vue]);

  return (
    <nav aria-label="Vues de l'écran Concurrents">
      <ul ref={listRef} className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TABS.map((t) => {
          const active = t.id === state.vue;
          return (
            <li key={t.id} className="shrink-0">
              <Link
                href={concurrentsHref(siteId, state, { vue: t.id })}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "block rounded-md px-3 py-1.5 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:py-2.5",
                  active && "bg-card font-medium text-foreground shadow-sm",
                )}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
