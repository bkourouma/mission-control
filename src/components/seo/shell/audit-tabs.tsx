"use client";

import { usePathname } from "next/navigation";
import { activeAuditTab, AUDIT_TABS } from "./audit-tabs-logic";
import { SubTabs } from "./sub-tabs";

/** Sous-onglets d'Audit. Aucun réglage d'adresse n'est conservé d'un onglet à l'autre. */
export function AuditTabs({ siteId }: { siteId: string }) {
  const pathname = usePathname();
  const tabs = AUDIT_TABS.map((t) => ({ id: t.id, label: t.label, href: t.href(siteId) }));
  return <SubTabs label="Sous-onglets de l'audit" tabs={tabs} active={activeAuditTab(pathname)} />;
}
