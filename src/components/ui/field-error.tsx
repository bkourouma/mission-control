import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Message d'erreur sous un champ. Lier avec `aria-describedby={id}` sur le champ et `aria-invalid`. Ne rend rien si vide. */
export function FieldError({ id, children, className }: { id?: string; children?: ReactNode; className?: string }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className={cn("mt-1 text-xs text-destructive", className)}>
      {children}
    </p>
  );
}
