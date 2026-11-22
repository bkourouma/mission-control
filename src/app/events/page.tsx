import type { Metadata } from "next";
import { Suspense } from "react";
import { EventsListView } from "@/components/crm/events-list-view";

export const metadata: Metadata = {
  title: "Événements & Présentations",
};

export default function EventsPage() {
  return (
    <Suspense>
      <EventsListView />
    </Suspense>
  );
}
