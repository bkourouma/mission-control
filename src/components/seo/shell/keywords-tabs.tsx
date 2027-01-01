"use client";

import { usePathname } from "next/navigation";
import { activeKeywordsTab, KEYWORDS_TABS } from "./keywords-tabs-logic";
import { SubTabs } from "./sub-tabs";

/** Sous-onglets de Mots-clés. */
export function KeywordsTabs({ siteId }: { siteId: string }) {
  const pathname = usePathname();
  const tabs = KEYWORDS_TABS.map((t) => ({ id: t.id, label: t.label, href: t.href(siteId) }));
  return <SubTabs label="Sous-onglets de la recherche de mots-clés" tabs={tabs} active={activeKeywordsTab(pathname)} />;
}
