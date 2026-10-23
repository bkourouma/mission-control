"use client";

import { useMemo, useState } from "react";
import { Tabs, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui/tabs";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { AlertRulesPanel } from "./alert-rules-panel";
import { AlertSettingsPanel } from "./alert-settings-panel";
import { AlertsList } from "./alerts-list";
import { createAlertsApi } from "./api-source";
import type { AlertsApi, AlertsScreenContext } from "./api-types";
import type { AlertsTab } from "./alerts-tabs";

const ITEMS: Array<TabItem<AlertsTab>> = [
  { value: "alertes", label: "Alertes" },
  { value: "reglages", label: "Réglages" },
  { value: "regles", label: "Règles personnalisées" },
];

/** Écran Alertes : la liste, les réglages du site et les règles personnalisées, en trois onglets. */
export function AlertsScreen({ context, api, initialTab }: { context: AlertsScreenContext; api?: AlertsApi; initialTab?: AlertsTab }) {
  const defaultApi = useMemo(() => createAlertsApi(context.siteId), [context.siteId]);
  const alerts = api ?? defaultApi;
  const base = useTabIds();
  const [tab, setTab] = useState<AlertsTab>(initialTab ?? "alertes");

  return (
    <div className="min-w-0 space-y-4">
      {alerts.demo && <DemoBanner what="Les alertes et les réglages ci-dessous sont fictifs : rien n'est enregistré ni envoyé." />}
      <Tabs base={base} label="Sections des alertes" items={ITEMS} value={tab} onChange={setTab} />
      <div {...tabPanelProps(base, tab)} className="min-w-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {tab === "alertes" && <AlertsList context={context} api={alerts} />}
        {tab === "reglages" && <AlertSettingsPanel api={alerts} />}
        {tab === "regles" && <AlertRulesPanel api={alerts} />}
      </div>
    </div>
  );
}
