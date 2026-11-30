"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import { activePositionsTab, carryRankQuery, POSITIONS_TABS } from "./positions-tabs-logic";
import { cn } from "@/lib/utils";

/**
 * Barre des sous-onglets de Positions : de vrais liens (une route par onglet), l'onglet actif vient de l'adresse.
 * Les liens reprennent les réglages communs de l'adresse (période, comparaison, appareil, lieu, étiquettes).
 * Défilante sur téléphone ; même style que `Tabs` du kit.
 */
export function PositionsTabs({ siteId }: { siteId: string }) {
  // useSearchParams impose une frontière Suspense ; le repli affiche les mêmes onglets sans réglages conservés.
  return (
    <Suspense fallback={<TabsList siteId={siteId} />}>
      <ConnectedTabs siteId={siteId} />
    </Suspense>
  );
}

function ConnectedTabs({ siteId }: { siteId: string }) {
  const search = useSearchParams();
  return <TabsList siteId={siteId} search={search.toString()} />;
}

function TabsList({ siteId, search }: { siteId: string; search?: string }) {
  const pathname = usePathname();
  const active = activePositionsTab(pathname);
  const listRef = useRef<HTMLUListElement>(null);

  // Téléphone : l'onglet actif est ramené dans la rangée défilante, sans faire défiler la page.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active]);

  return (
    // suppressHydrationWarning : la frontière Suspense ci-dessus s'hydrate après le reste de la page. Si une fiche modale
    // (Radix) s'ouvre entre-temps, elle pose aria-hidden sur ce bloc (attribut ajouté hors de React, voulu) ; sans cette
    // consigne React signale (en développement seulement) une différence d'attribut avec le HTML du serveur.
    <nav aria-label="Sous-onglets de Positions" suppressHydrationWarning>
      <ul
        ref={listRef}
        className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {POSITIONS_TABS.map((t) => {
          const isActive = t.id === active;
          return (
            <li key={t.id} className="shrink-0">
              <Link
                href={carryRankQuery(t.href(siteId), search)}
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
