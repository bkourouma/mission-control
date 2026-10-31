import { Badge } from "@/components/ui/badge";
import { PRIORITY_LABELS, STATUS_LABELS, type RecommendationPriority, type RecommendationStatus } from "@/lib/seo/superviseur/types";
import { cn } from "@/lib/utils";

/** Teintes par étape ; le libellé texte accompagne toujours la couleur. */
const STATUS_TONE: Record<RecommendationStatus, string> = {
  PROPOSED: "bg-muted text-foreground",
  APPROVED: "bg-info/15 text-info",
  IN_PROGRESS: "bg-info/15 text-info",
  PR_OPEN: "bg-info/15 text-info",
  INTEGRATED: "bg-info/15 text-info",
  READY_TO_MERGE: "bg-ok text-background font-semibold",
  VERIFYING: "bg-info/15 text-info",
  MERGED: "bg-ok/15 text-ok",
  DEPLOYING: "bg-info/15 text-info",
  DONE: "bg-ok/15 text-ok",
  DISMISSED: "bg-muted text-muted-foreground",
  RESOLVED: "bg-muted text-muted-foreground",
  FAILED: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  ROLLED_BACK: "bg-high/15 text-high",
};

const PRIORITY_TONE: Record<RecommendationPriority, string> = {
  HIGH: "bg-urgent/15 text-urgent",
  MEDIUM: "bg-high/15 text-high",
  LOW: "bg-muted text-muted-foreground",
};

/** Statut d'une recommandation (texte + teinte). */
export function StatusBadge({ status, className }: { status: RecommendationStatus; className?: string }) {
  return (
    <Badge data-status={status} className={cn("h-auto min-h-5 whitespace-normal", STATUS_TONE[status], className)}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}

/** Priorité d'une recommandation : « Priorité haute », « Priorité moyenne », « Priorité basse ». */
export function PriorityBadge({ priority, className }: { priority: RecommendationPriority; className?: string }) {
  return (
    <Badge data-priority={priority} className={cn("h-auto min-h-5 whitespace-normal", PRIORITY_TONE[priority], className)}>
      Priorité {PRIORITY_LABELS[priority].toLowerCase()}
    </Badge>
  );
}
