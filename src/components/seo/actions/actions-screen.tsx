"use client";

import { useMemo, useState } from "react";
import { Tabs, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui/tabs";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { createActionsApi } from "./api-source";
import type { ActionsApi, ActionsScreenContext } from "./api-types";
import { IdeasTab } from "./ideas-tab";
import { TasksTab } from "./tasks-tab";

export const ACTIONS_TABS = ["idees", "taches"] as const;
export type ActionsTab = (typeof ACTIONS_TABS)[number];

const ITEMS: Array<TabItem<ActionsTab>> = [
  { value: "idees", label: "Idées" },
  { value: "taches", label: "Tâches" },
];

/** Onglet demandé par l'adresse (`?onglet=taches`), « idees » par défaut. */
export function actionsTabFromParam(value: string | string[] | undefined): ActionsTab {
  const v = Array.isArray(value) ? value[0] : value;
  return (ACTIONS_TABS as readonly string[]).includes(v ?? "") ? (v as ActionsTab) : "idees";
}

/** Écran Actions : les idées calculées sur vos données et le suivi des tâches, en deux onglets. */
export function ActionsScreen({ context, api, initialTab }: { context: ActionsScreenContext; api?: ActionsApi; initialTab?: ActionsTab }) {
  const defaultApi = useMemo(() => createActionsApi(context.siteId), [context.siteId]);
  const actions = api ?? defaultApi;
  const base = useTabIds();
  const [tab, setTab] = useState<ActionsTab>(initialTab ?? "idees");

  return (
    <div className="min-w-0 space-y-4">
      {actions.demo && <DemoBanner what="Les idées et les tâches ci-dessous sont fictives : rien n'est enregistré." />}
      <Tabs base={base} label="Sections du plan d'actions" items={ITEMS} value={tab} onChange={setTab} />
      <div {...tabPanelProps(base, tab)} className="min-w-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {tab === "idees" && <IdeasTab api={actions} />}
        {tab === "taches" && <TasksTab api={actions} />}
      </div>
    </div>
  );
}
