"use client";

import { usePathname } from "next/navigation";
import { activeWritingTab, WRITING_TABS } from "./writing-tabs-logic";
import { SubTabs } from "./sub-tabs";

/** Sous-onglets de Rédaction. */
export function WritingTabs({ siteId }: { siteId: string }) {
  const pathname = usePathname();
  const tabs = WRITING_TABS.map((t) => ({ id: t.id, label: t.label, href: t.href(siteId) }));
  return <SubTabs label="Sous-onglets de la rédaction" tabs={tabs} active={activeWritingTab(pathname)} />;
}
