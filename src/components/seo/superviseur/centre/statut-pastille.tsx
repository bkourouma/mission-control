import { AlertCircle, Ban, Check, CircleDashed, Clock, Loader2, type LucideIcon } from "lucide-react";
import type { CentreStatut } from "@/lib/seo/superviseur/centre/types";
import { cn } from "cn";
import { libelleStatut } from "./pilotage-logic";

const ICONES: Record<CentreStatut, LucideIcon> = {
  JAMAIS: CircleDashed,
  EN_FILE: Clock,
  EN_COURS: Loader2,
  OK: Check,
  ECHEC: AlertCircle,
  INDISPONIBLE: Ban,
};

const COULEURS: Record<CentreStatut, string> = {
  JAMAIS: "text-muted-foreground",
  EN_FILE: "text-info",
  EN_COURS: "text-info",
  OK: "text-success",
  ECHEC: "text-destructive",
  INDISPONIBLE: "text-warning",
};

/** Pastille de statut : toujours une icône + un libellé (jamais la couleur seule). `compact` = icône seule, libellé pour lecteurs d'écran. */
export function StatutPastille({ statut, compact = false, className }: { statut: CentreStatut; compact?: boolean; className?: string }) {
  const Icone = ICONES[statut];
  const libelle = libelleStatut(statut);
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", COULEURS[statut], className)}>
      <Icone aria-hidden="true" className={cn("size-3.5 shrink-0", statut === "EN_COURS" && "animate-spin motion-reduce:animate-none")} />
      {compact ? <span className="sr-only">{libelle}</span> : <span>{libelle}</span>}
    </span>
  );
}
