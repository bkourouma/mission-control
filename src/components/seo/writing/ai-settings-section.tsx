import { CheckCircle2, KeyRound } from "lucide-react";
import type { AiSpendStatus, AiState } from "@/lib/seo/ai/types";
import { cn } from "@/lib/utils";
import { AiSpendPanel } from "./ai-spend-panel";

/**
 * Section « IA » des paramètres du site : état de la clé et du modèle, dépense du mois, plafond mensuel modifiable.
 * Composant sans état, utilisable côté serveur : l'état et la dépense viennent de la page ; le bloc dépense et plafond est un composant client. Jamais de clé affichée.
 */
export function AiSettingsSection({ siteId, state, spend, className }: { siteId: string; state: AiState; spend: AiSpendStatus | null; className?: string }) {
  return (
    <div className={cn("space-y-5", className)}>
      <div className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">État de l&apos;IA</h3>
        {state.configured ? (
          <div role="status" className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <p>
              <strong className="font-medium">Active.</strong>{" "}
              <span className="text-muted-foreground">
                Modèle utilisé : <span className="break-all font-mono text-foreground">{state.model}</span>
              </span>
            </p>
          </div>
        ) : (
          <div role="status" className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
            <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="space-y-1">
              <p>
                <strong className="font-medium">Non configurée.</strong>
              </p>
              <p className="text-muted-foreground">
                Les rédactions et analyses par l&apos;IA sont désactivées. Transmettez ce message à la personne qui administre le tableau de bord : « le service d&apos;IA n&apos;est pas connecté ».
              </p>
            </div>
          </div>
        )}
      </div>

      <AiSpendPanel siteId={siteId} spend={spend} />
    </div>
  );
}
