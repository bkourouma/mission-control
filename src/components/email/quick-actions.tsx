"use client";

import { Archive, CircleAlert, Clock, Mail, MailOpen } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
            className={cn("text-muted-foreground hover:text-foreground pointer-coarse:size-11", active && "bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary")}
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

/**
 * Confirmation d'archivage : l'application ne sait pas désarchiver (l'API le refuse), l'action est donc
 * sans retour depuis Mission Control. `onConfirm` ne doit rien attendre : la liste réagit tout de suite.
 */
export function ArchiveConfirm({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange: (open: boolean) => void; onConfirm: () => void }) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Archiver ce message ?"
      description="Il quittera la boîte globale. Il reste dans votre messagerie d'origine, mais il ne peut pas encore être désarchivé d'ici."
      confirmLabel="Archiver"
      onConfirm={onConfirm}
    />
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
  const [confirming, setConfirming] = useState(false);
  const act = (p: Parameters<typeof patch.mutate>[0]["patch"], message?: string, after?: () => void) =>
    patch.mutate(
      { id: email.id, patch: p },
      {
        onSuccess: () => {
          if (message) toast.success(message); // l'archivage est déjà annoncé par le hook
          after?.();
        },
      },
    );

  return (
    <div className={cn("flex items-center gap-0.5", className)}>
      <IconAction label={email.isRead ? "Marquer comme non lu" : "Marquer comme lu"} onClick={() => act({ isRead: !email.isRead }, email.isRead ? "Marqué comme non lu" : "Marqué comme lu")}>
        {email.isRead ? <Mail /> : <MailOpen />}
      </IconAction>
      <IconAction
        label="Nécessite une action"
        active={email.workflow === "NEEDS_ACTION"}
        onClick={() => act({ workflow: email.workflow === "NEEDS_ACTION" ? "NONE" : "NEEDS_ACTION" }, email.workflow === "NEEDS_ACTION" ? "Repère « À traiter » retiré" : "Marqué « À traiter »")}
      >
        <CircleAlert />
      </IconAction>
      <IconAction
        label="En attente d'une réponse"
        active={email.workflow === "WAITING"}
        onClick={() => act({ workflow: email.workflow === "WAITING" ? "NONE" : "WAITING" }, email.workflow === "WAITING" ? "Repère « En attente » retiré" : "Marqué « En attente »")}
      >
        <Clock />
      </IconAction>
      <IconAction label="Archiver" onClick={() => setConfirming(true)}>
        <Archive />
      </IconAction>
      <ArchiveConfirm open={confirming} onOpenChange={setConfirming} onConfirm={() => act({ archived: true }, undefined, onArchived)} />
    </div>
  );
}
