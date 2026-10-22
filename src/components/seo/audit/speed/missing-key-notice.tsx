import { KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";

/** Message affiché quand la clé PageSpeed Insights est absente. N'affiche et ne lit jamais aucune valeur d'environnement. */
export function MissingKeyNotice({ variableName = "PAGESPEED_API_KEY", className }: { variableName?: string; className?: string }) {
  return (
    <div role="status" className={cn("flex min-w-0 items-start gap-3 rounded-xl border border-border bg-card p-4", className)}>
      <KeyRound className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-medium">La clé PageSpeed Insights n&apos;est pas configurée : les mesures utilisent le quota réduit de Google.</p>
        <p className="text-sm text-muted-foreground">
          Une mesure peut être refusée lorsque ce quota est atteint. Pour l&apos;administrateur : ajoutez la clé dans la variable d&apos;environnement <code className="rounded bg-muted px-1 py-0.5 text-xs">{variableName}</code> du
          serveur, puis redémarrez l&apos;application.
        </p>
      </div>
    </div>
  );
}
