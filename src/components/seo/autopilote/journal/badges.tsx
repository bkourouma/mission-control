import { Badge } from "@/components/ui/badge";
import { EVENT_SEVERITY_LABELS, type EventSeverity } from "@/lib/seo/autopilote/types";
import { cn } from "@/lib/utils";

/** Teintes par gravité ; le libellé texte accompagne toujours la couleur. */
const SEVERITY_TONE: Record<EventSeverity, string> = {
  INFO: "bg-muted text-foreground",
  WARNING: "bg-high/15 text-high",
  CRITICAL: "bg-urgent/15 text-urgent",
};

/** Gravité d'un événement : « Information », « À surveiller » ou « Critique ». */
export function SeverityBadge({ severity, className }: { severity: EventSeverity; className?: string }) {
  return (
    <Badge data-severity={severity} className={cn("h-auto min-h-5 whitespace-normal", SEVERITY_TONE[severity], className)}>
      {EVENT_SEVERITY_LABELS[severity]}
    </Badge>
  );
}
