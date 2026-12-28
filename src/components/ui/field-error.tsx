import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

/** Message d'erreur sous un champ. Lier avec `aria-describedby={id}` sur le champ et `aria-invalid`. Ne rend rien si vide. */
export function FieldError({ id, children, className }: { id?: string; children?: ReactNode; className?: string }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" data-slot="field-error" className={cn("mt-1 flex items-start gap-1 text-xs text-destructive", className)}>
      <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
