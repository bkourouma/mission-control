import type { Metadata } from "next";
import { Suspense } from "react";
import { ContactsListView } from "@/components/crm/contacts-list-view";

export const metadata: Metadata = {
  title: "Prospects · CRM",
  description: "Liste et suivi des prospects",
};

export default function ContactsPage() {
  return (
    <Suspense>
      <ContactsListView />
    </Suspense>
  );
}
