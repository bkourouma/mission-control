import type { Metadata } from "next";
import { Bell } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";

export const metadata: Metadata = { title: "Alertes" };

export default function SeoAlertsPage() {
  return <ComingSoon title="Écran en préparation" description="Vous pourrez ici définir des règles d'alerte et consulter les dégradations détectées sur votre site." icon={Bell} />;
}
