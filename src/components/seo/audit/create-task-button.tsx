import { ListPlus } from "lucide-react";
import { InfoTip } from "@/components/seo/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Texte de l'infobulle du bouton « Créer une tâche » (fonction à venir). */
export const CREATE_TASK_TIP = "Bientôt : plan d'actions";

/**
 * Bouton « Créer une tâche » désactivé en attendant le plan d'actions, avec son infobulle. `compact` masque le texte
 * visible sur petit écran (le nom accessible reste complet) pour ne pas élargir la ligne.
 */
export function CreateTaskButton({ label, compact = false, className }: { label: string; compact?: boolean; className?: string }) {
  return (
    <span className={cn("relative z-10 inline-flex items-center gap-0.5", className)}>
      <Button type="button" variant="outline" size="sm" disabled aria-disabled="true" aria-label={`Créer une tâche : ${label}`}>
        <ListPlus aria-hidden /> <span className={compact ? "max-sm:sr-only" : undefined}>Créer une tâche</span>
      </Button>
      <InfoTip label="Créer une tâche" text={CREATE_TASK_TIP} />
    </span>
  );
}
