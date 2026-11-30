/** Placeholder : rempli par le lot C2. */
import { Workflow } from "lucide-react";
import { EmptyState } from "@/components/seo/ui/empty-state";

export function AutomatisationsScreen() {
  return (
    <EmptyState
      icon={Workflow}
      title="Les automatisations seront bientôt disponibles"
      description="Vous pourrez bientôt régler ici ce que le superviseur fait seul. Revenez très prochainement."
    />
  );
}
