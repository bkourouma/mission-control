import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { EVENT_SEVERITY_LABELS, type EventSeverity } from "@/lib/seo/autopilote/types";
import { cn } from "@/lib/utils";

/** Teinte et icône par gravité ; le libellé texte accompagne toujours la couleur. */
const SEVERITY_STYLE = {
  INFO: { variant: "info", Icon: Info },
  WARNING: { variant: "warning", Icon: TriangleAlert },
  CRITICAL: { variant: "urgent", Icon: CircleAlert },
} as const;

/** Gravité d'un événement : « Information », « À surveiller » ou « Critique ». */
export function SeverityBadge({ severity, className }: { severity: EventSeverity; className?: string }) {
  const { variant, Icon } = SEVERITY_STYLE[severity];
  return (
    <Badge variant={variant} data-severity={severity} className={cn("h-auto min-h-5 whitespace-normal", className)}>
      <Icon aria-hidden />
      {EVENT_SEVERITY_LABELS[severity]}
    </Badge>
  );
}
