import type { Metadata } from "next";
import { RsvpPublicView } from "@/components/crm/rsvp-public-view";

export const metadata: Metadata = {
  title: "Réponse à l'invitation · Événement",
  robots: { index: false, follow: false },
};

export default async function RsvpPage({ params }: PageProps<"/rsvp/[token]">) {
  const { token } = await params;
  return <RsvpPublicView token={token} />;
}
