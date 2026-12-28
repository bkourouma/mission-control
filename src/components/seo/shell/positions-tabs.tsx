"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { activePositionsTab, carryRankQuery, POSITIONS_TABS } from "./positions-tabs-logic";
import { SubTabs } from "./sub-tabs";

/**
 * Sous-onglets de Positions. Les liens reprennent les réglages communs de l'adresse (période, comparaison,
 * appareil, lieu, étiquettes).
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
  const tabs = POSITIONS_TABS.map((t) => ({ id: t.id, label: t.label, href: carryRankQuery(t.href(siteId), search) }));
  return <SubTabs label="Sous-onglets de Positions" tabs={tabs} active={activePositionsTab(pathname)} />;
}
