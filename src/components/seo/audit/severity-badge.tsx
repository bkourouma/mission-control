import { CircleAlert, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { AUDIT_SEVERITY_LABELS, type AuditSeverity } from "@/lib/seo/audit/types";
import { cn } from "@/lib/utils";
import { SEVERITY_BADGE } from "./tones";

const ICONS: Record<AuditSeverity, LucideIcon> = { ERROR: CircleAlert, WARNING: TriangleAlert, NOTICE: Info };

/** Pastille de niveau d'un problème : icône + libellé (Erreur, Avertissement, Remarque). Jamais la couleur seule. */
export function SeverityBadge({ severity, className }: { severity: AuditSeverity; className?: string }) {
  const Icon = ICONS[severity];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", SEVERITY_BADGE[severity], className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {AUDIT_SEVERITY_LABELS[severity]}
    </span>
  );
}

/** Icône seule d'un niveau (décorative : le libellé doit figurer à côté). */
export function SeverityIcon({ severity, className }: { severity: AuditSeverity; className?: string }) {
  const Icon = ICONS[severity];
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}
