import type { Metadata } from "next";
import { EventDetailView } from "@/components/crm/event-detail-view";

export const metadata: Metadata = {
  title: "Détail événement",
};

export default async function EventDetailPage({ params }: PageProps<"/events/[id]">) {
  const { id } = await params;
  return <EventDetailView id={id} />;
}
