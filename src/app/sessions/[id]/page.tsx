import type { Metadata } from "next";
import { SessionView } from "@/components/sessions/session-view";

export const metadata: Metadata = { title: "Session Claude" };

export default async function SessionPage({ params }: PageProps<"/sessions/[id]">) {
  const { id } = await params;
  return <SessionView id={id} />;
}
