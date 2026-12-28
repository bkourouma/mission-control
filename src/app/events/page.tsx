import type { Metadata } from "next";
import { EventsListView } from "@/components/crm/events-list-view";

export const metadata: Metadata = {
  title: "Événements & Présentations",
};

export default async function EventsPage({ searchParams }: PageProps<"/events">) {
  // « Voir les événements » d'une campagne arrive avec ?campaignId=…
  const { campaignId } = await searchParams;
  const id = typeof campaignId === "string" ? campaignId : "";
  return <EventsListView key={id} initialCampaignId={id} />;
}
