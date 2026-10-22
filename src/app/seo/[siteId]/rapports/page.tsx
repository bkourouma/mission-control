import type { Metadata } from "next";
import { FileText } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";

export const metadata: Metadata = { title: "Rapports" };

export default function SeoReportsPage() {
  return <ComingSoon title="Écran en préparation" description="Vous pourrez ici composer des rapports PDF, planifier leur envoi et retrouver votre historique." icon={FileText} />;
}
