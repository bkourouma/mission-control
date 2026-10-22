import type { Metadata } from "next";
import { ListChecks } from "lucide-react";
import { ComingSoon } from "@/components/seo/ui/coming-soon";

export const metadata: Metadata = { title: "Actions" };

export default function SeoActionsPage() {
  return <ComingSoon title="Écran en préparation" description="Vous pourrez ici suivre vos tâches SEO, leur échéance et la personne qui en est responsable." icon={ListChecks} />;
}
