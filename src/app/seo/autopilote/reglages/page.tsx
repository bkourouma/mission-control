import type { Metadata } from "next";
import { ReglagesScreen } from "@/components/seo/autopilote/reglages/global/reglages-screen";

export const metadata: Metadata = { title: "Réglages de l'autopilote" };
// L'état de l'autopilote change à tout moment : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default function AutopiloteReglagesPage() {
  return <ReglagesScreen />;
}
