import type { Metadata } from "next";
import { CampaignsListView } from "@/components/crm/campaigns-list-view";

export const metadata: Metadata = {
  title: "Campagnes d'événements",
};

export default function CampaignsPage() {
  return <CampaignsListView />;
}
