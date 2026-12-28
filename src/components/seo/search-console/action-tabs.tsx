"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ACTION_TABS, ACTION_TAB_LABELS, withActionTabParam, type ActionTab } from "./logic";
import { SegmentedTabs, tabPanelProps, useTabIds, type TabItem } from "./segmented-tabs";

/** Ce que montre chaque piste, et quoi en faire (vocabulaire de métier expliqué en une phrase). */
const ACTION_TAB_HELP: Record<ActionTab, string> = {
  portee: "Recherches pour lesquelles vous êtes déjà vus, mais pas encore dans les toutes premières places : un petit effort sur la page peut rapporter des clics.",
  cannibalisation: "La cannibalisation : plusieurs de vos pages se disputent la même recherche et se gênent. Gardez la page à privilégier et renforcez-la.",
  declin: "Pages qui reçoivent nettement moins de clics qu'avant : mettez leur contenu à jour.",
};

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
      <p className="text-sm text-muted-foreground">{ACTION_TAB_HELP[active]}</p>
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
