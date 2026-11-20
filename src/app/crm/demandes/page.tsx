import type { Metadata } from "next";
import { Suspense } from "react";
import { SiteFormInboxView } from "@/components/crm/site-form-inbox-view";

export const metadata: Metadata = {
  title: "Demandes des sites · CRM",
  description: "Réception et traitement des demandes envoyées depuis les sites.",
};

export default function SiteFormInboxPage() {
  return <Suspense><SiteFormInboxView /></Suspense>;
}
