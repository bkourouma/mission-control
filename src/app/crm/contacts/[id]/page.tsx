import type { Metadata } from "next";
import { ContactDetailView } from "@/components/crm/contact-detail-view";

export const metadata: Metadata = {
  title: "Fiche prospect · CRM",
};

export default async function ContactDetailPage({ params }: PageProps<"/crm/contacts/[id]">) {
  const { id } = await params;
  return <ContactDetailView id={id} />;
}
