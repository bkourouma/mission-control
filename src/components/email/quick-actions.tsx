"use client";

import { Archive, CircleAlert, Clock, Mail, MailOpen } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEmailPatch } from "@/lib/hooks";
import type { EmailListItem } from "@/lib/types";
import { cn } from "@/lib/utils";

function IconAction({ label, onClick, active, children }: { label: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={active}
            className={cn("text-muted-foreground hover:text-foreground pointer-coarse:size-10", active && "bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary")}
            onClick={(e) => {
              e.stopPropagation();
              onClick();
            }}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Boutons d'action rapide d'un email : lu/non lu, « nécessite action », « en attente », archiver. */
export function QuickActions({
  email,
  className,
  onArchived,
}: {
  email: Pick<EmailListItem, "id" | "isRead" | "workflow">;
  className?: string;
  onArchived?: () => void;
}) {
  const patch = useEmailPatch();
  const act = (p: Parameters<typeof patch.mutate>[0]["patch"], after?: () => void) => patch.mutate({ id: email.id, patch: p }, { onSuccess: after });

  return (
    <div className={cn("flex items-center gap-0.5", className)}>
      <IconAction label={email.isRead ? "Marquer comme non lu" : "Marquer comme lu"} onClick={() => act({ isRead: !email.isRead })}>
        {email.isRead ? <Mail /> : <MailOpen />}
      </IconAction>
      <IconAction
        label={email.workflow === "NEEDS_ACTION" ? "Retirer « nécessite action »" : "Nécessite action"}
        active={email.workflow === "NEEDS_ACTION"}
        onClick={() => act({ workflow: email.workflow === "NEEDS_ACTION" ? "NONE" : "NEEDS_ACTION" })}
      >
        <CircleAlert />
      </IconAction>
      <IconAction
        label={email.workflow === "WAITING" ? "Retirer « en attente »" : "En attente d'une réponse"}
        active={email.workflow === "WAITING"}
        onClick={() => act({ workflow: email.workflow === "WAITING" ? "NONE" : "WAITING" })}
      >
        <Clock />
      </IconAction>
      <IconAction label="Archiver" onClick={() => act({ archived: true }, onArchived)}>
        <Archive />
      </IconAction>
    </div>
  );
}
