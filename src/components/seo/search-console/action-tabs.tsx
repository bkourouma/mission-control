"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ACTION_TABS, ACTION_TAB_LABELS, withActionTabParam, type ActionTab } from "./logic";
import { SegmentedTabs, tabPanelProps, useTabIds, type TabItem } from "./segmented-tabs";

/**
 * Onglets « À portée de main / Cannibalisation / Contenus en déclin ». L'onglet actif vient de l'URL (`action`, lu côté serveur) :
 * seule sa section est chargée, fournie en `children`. Un changement d'onglet remplace l'URL sans défilement et conserve les
 * autres paramètres (période, comparaison, marque, onglet du détail).
 */
export function ActionTabs({ active, children }: { active: ActionTab; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const base = useTabIds();
  const items: Array<TabItem<ActionTab>> = ACTION_TABS.map((t) => ({ value: t, label: ACTION_TAB_LABELS[t] }));

  function select(next: ActionTab) {
    if (next === active) return;
    const query = withActionTabParam(searchParams, next).toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  }

  return (
    <div className="min-w-0 space-y-3">
      <SegmentedTabs base={base} label="Pistes d'action" items={items} value={active} onChange={select} className="w-fit" />
      <div
        {...tabPanelProps(base, active)}
        aria-busy={pending}
        className={cn(
          "min-w-0 space-y-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          pending && "opacity-70 transition-opacity",
        )}
      >
        {children}
      </div>
    </div>
  );
}
