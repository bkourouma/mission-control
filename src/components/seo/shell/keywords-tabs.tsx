"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { activeKeywordsTab, KEYWORDS_TABS } from "./keywords-tabs-logic";
import { cn } from "@/lib/utils";

/**
 * Barre des sous-onglets de Mots-clés : de vrais liens (une route par onglet), l'onglet actif vient de l'adresse.
 * Même style que AuditTabs.
 */
export function KeywordsTabs({ siteId }: { siteId: string }) {
  const pathname = usePathname();
  const active = activeKeywordsTab(pathname);
  const listRef = useRef<HTMLUListElement>(null);

  // Téléphone : l'onglet actif est ramené dans la rangée défilante, sans faire défiler la page.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active]);

  return (
    <nav aria-label="Sous-onglets de la recherche de mots-clés">
      <ul
        ref={listRef}
        className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {KEYWORDS_TABS.map((t) => {
          const isActive = t.id === active;
          return (
            <li key={t.id} className="shrink-0">
              <Link
                href={t.href(siteId)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "block rounded-md px-3 py-1.5 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:py-2.5",
                  isActive && "bg-card font-medium text-foreground shadow-sm",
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
