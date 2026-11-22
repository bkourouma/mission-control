import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** Indicateur de chargement. `label` est annoncé aux lecteurs d'écran ; l'animation est coupée si l'utilisateur réduit les animations. */
export function Spinner({ label = "Chargement…", className }: { label?: string; className?: string }) {
  return (
    <span role="status" className="inline-flex items-center">
      <Loader2 aria-hidden className={cn("size-4 animate-spin motion-reduce:animate-none", className)} />
      <span className="sr-only">{label}</span>
    </span>
  );
}
