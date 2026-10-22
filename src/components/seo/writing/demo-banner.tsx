import { FlaskConical } from "lucide-react";

/** Bandeau affiché tant qu'un écran lit des données de démonstration (aucun appel réel, aucun coût). */
export function DemoBanner({ what }: { what: string }) {
  return (
    <p role="note" className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
      <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <strong className="font-medium text-foreground">Données de démonstration.</strong> {what}
      </span>
    </p>
  );
}
