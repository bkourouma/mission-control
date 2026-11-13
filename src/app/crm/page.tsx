import type { Metadata } from "next";
import { CrmOverviewView } from "@/components/crm/crm-overview-view";

export const metadata: Metadata = {
  title: "CRM & Événements",
  description: "Pilotage des prospects, des événements et des campagnes",
};

export default function CrmPage() {
  return <CrmOverviewView />;
}
