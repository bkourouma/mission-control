import { CircleCheck, CircleX, Clock, Loader2, OctagonX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { RUN_STATUS_META } from "@/lib/claude-run-events";
import type { RunStatusDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const ICON = { QUEUED: Clock, RUNNING: Loader2, SUCCESS: CircleCheck, FAILED: CircleX, STOPPED: OctagonX } as const;
const VARIANT = { QUEUED: "secondary", RUNNING: "warning", SUCCESS: "success", FAILED: "urgent", STOPPED: "secondary" } as const;

/** État d'un run : texte + icône (la couleur seule ne suffit pas à le comprendre). */
export function RunStatusBadge({ status, stopRequested = false, className }: { status: RunStatusDto; stopRequested?: boolean; className?: string }) {
  const Icon = ICON[status];
  const meta = RUN_STATUS_META[status];
  return (
    <Badge variant={VARIANT[status]} className={className}>
      <Icon className={cn(status === "RUNNING" && "animate-spin motion-reduce:animate-none")} aria-hidden />
      {stopRequested && status === "RUNNING" ? "Arrêt en cours" : meta.label}
    </Badge>
  );
}
