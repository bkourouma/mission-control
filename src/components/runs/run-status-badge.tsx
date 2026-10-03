import { CircleCheck, CircleX, Clock, Loader2, OctagonX } from "lucide-react";
import { RUN_STATUS_META } from "@/lib/claude-run-events";
import type { RunStatusDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const ICON = { QUEUED: Clock, RUNNING: Loader2, SUCCESS: CircleCheck, FAILED: CircleX, STOPPED: OctagonX } as const;

/** État d'un run : texte + icône (la couleur seule ne suffit pas à le comprendre). */
export function RunStatusBadge({ status, stopRequested = false, className }: { status: RunStatusDto; stopRequested?: boolean; className?: string }) {
  const Icon = ICON[status];
  const meta = RUN_STATUS_META[status];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium", meta.cls, className)}>
      <Icon className={cn("size-3.5", status === "RUNNING" && "animate-spin")} aria-hidden />
      {stopRequested && status === "RUNNING" ? "Arrêt en cours" : meta.label}
    </span>
  );
}
