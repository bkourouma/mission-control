import type { Metadata } from "next";
import { AutomatisationsScreen } from "@/components/seo/superviseur/centre/automatisations-screen";
import { CentreTabs } from "@/components/seo/superviseur/centre/centre-tabs";
import { JournalScreen } from "@/components/seo/superviseur/centre/journal-screen";
import { PilotageScreen } from "@/components/seo/superviseur/centre/pilotage-screen";
import { vueFromSearch } from "@/components/seo/superviseur/centre/vues";
import { ChatScreen } from "@/components/seo/superviseur/chat/chat-screen";
import { InboxScreen } from "@/components/seo/superviseur/inbox-screen";
import { filtersFromSearch } from "@/components/seo/superviseur/logic";

export const metadata: Metadata = { title: "Pilotage" };
// Le centre change à chaque passage : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/** Centre de pilotage SEO à onglets (`?vue=`). Les recommandations gardent leurs filtres dans l'adresse (`?site=…&etape=…`). */
export default async function SuperviseurPage({ searchParams }: PageProps<"/seo/superviseur">) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") params.set(key, first);
  }
  const vue = vueFromSearch(params);
  return (
    <CentreTabs vue={vue}>
      {vue === "pilotage" ? <PilotageScreen /> : null}
      {vue === "recommandations" ? <InboxScreen initialFilters={filtersFromSearch(params)} /> : null}
      {vue === "automatisations" ? <AutomatisationsScreen /> : null}
      {vue === "journal" ? <JournalScreen /> : null}
      {vue === "discussion" ? <ChatScreen /> : null}
    </CentreTabs>
  );
}
