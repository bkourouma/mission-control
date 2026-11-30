/** Placeholder : rempli par le lot C2. */
import { ScrollText } from "lucide-react";
import { EmptyState } from "@/components/seo/ui/empty-state";

export function JournalScreen() {
  return (
    <EmptyState
      icon={ScrollText}
      title="Le journal sera bientôt disponible"
      description="Vous y verrez bientôt l'historique des actions menées par le superviseur. Revenez très prochainement."
    />
  );
}
