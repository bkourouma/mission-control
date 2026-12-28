import { ArrowUp, Flame, Minus } from "lucide-react";
import type { Priority } from "@/lib/email/types";
import { cn } from "@/lib/utils";

const META: Record<Priority, { label: string; cls: string; icon: typeof Flame }> = {
  URGENT: { label: "Urgent", cls: "bg-urgent/15 text-urgent ring-urgent/35", icon: Flame },
  HIGH: { label: "Élevée", cls: "bg-warning/15 text-warning ring-warning/35", icon: ArrowUp },
  NORMAL: { label: "Normale", cls: "bg-muted text-muted-foreground ring-border", icon: Minus },
  LOW: { label: "Faible", cls: "bg-muted text-muted-foreground ring-border", icon: Minus },
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  URGENT: META.URGENT.label,
  HIGH: META.HIGH.label,
  NORMAL: META.NORMAL.label,
  LOW: META.LOW.label,
};

/**
 * Badge de priorité. Dans les listes on n'affiche que URGENT / ÉLEVÉE (le reste = du bruit) ;
 * `showAll` l'affiche toujours (volet de lecture).
 */
export function PriorityBadge({ priority, showAll = false, className }: { priority: Priority; showAll?: boolean; className?: string }) {
  if (!showAll && priority !== "URGENT" && priority !== "HIGH") return null;
  const { label, cls, icon: Icon } = META[priority];
  return (
    <span
      className={cn("relative inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs leading-none font-semibold ring-1", cls, className)}
    >
      <Icon className="size-3" aria-hidden />
      <span className="sr-only">Priorité : </span>
      {label}
    </span>
  );
}
