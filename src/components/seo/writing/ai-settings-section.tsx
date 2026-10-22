import { CheckCircle2, KeyRound } from "lucide-react";
import type { AiSpendStatus, AiState } from "@/lib/seo/ai/types";
import { cn } from "@/lib/utils";
import { AiSpendPanel } from "./ai-spend-panel";

/**
 * Section « IA » des paramètres du site : état de la clé et du modèle, dépense du mois, plafond mensuel modifiable.
 * Composant sans état, utilisable côté serveur : l'état et la dépense viennent de la page ; le bloc dépense et plafond est un composant client. Jamais de clé affichée.
 */
export function AiSettingsSection({ state, spend, className }: { state: AiState; spend: AiSpendStatus | null; className?: string }) {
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
                <strong className="font-medium">Non configurée.</strong> {state.message && <span className="text-muted-foreground">{state.message}</span>}
              </p>
              <p className="text-muted-foreground">
                Pour l&apos;activer, ajoutez la variable <code className="font-mono text-foreground">OPENROUTER_API_KEY</code> dans le fichier{" "}
                <code className="font-mono text-foreground">.env</code> du serveur, puis redémarrez l&apos;application.
              </p>
            </div>
          </div>
        )}
      </div>

      <AiSpendPanel spend={spend} />
    </div>
  );
}
