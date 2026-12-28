"use client";

import { Paperclip, Star } from "lucide-react";
import { memo } from "react";
import { PriorityBadge } from "@/components/email/priority-badge";
import { QuickActions } from "@/components/email/quick-actions";
import { senderLabel, shortDate } from "@/lib/format";
import type { EmailListItem } from "@/lib/types";
import { cn } from "@/lib/utils";

export function WorkflowChip({ workflow }: { workflow: EmailListItem["workflow"] }) {
  if (workflow === "NONE") return null;
  const needs = workflow === "NEEDS_ACTION";
  return (
    <span
      className={cn(
        "shrink-0 rounded px-1.5 py-0.5 text-xs leading-none font-semibold ring-1",
        needs ? "bg-warning/15 text-warning ring-warning/30" : "bg-info/12 text-info ring-info/30",
      )}
    >
      {needs ? "À traiter" : "En attente"}
    </span>
  );
}

/**
 * Une ligne de courrier : expéditeur + heure / objet + priorité / résumé d'une ligne (+ nom du compte).
 * La bande de gauche a la couleur du compte ; le point indique un message non lu.
 *  - variant « list » (boîte globale) : actions rapides au survol, en bas à droite (elles ne recouvrent
 *    ni le badge d'urgence ni l'heure) ;
 *  - variant « feed » (accueil)      : actions toujours visibles à droite (écrans ≥ md), objet sur deux lignes.
 * Sur écran tactile, les actions sont dans le volet de lecture.
 */
export const EmailRow = memo(function EmailRow({
  email,
  selected,
  onSelect,
  variant = "list",
  showAccount = false,
}: {
  email: EmailListItem;
  selected?: boolean;
  onSelect: (id: string) => void;
  variant?: "list" | "feed";
  /** Affiche le nom du compte (utile quand plusieurs comptes sont mélangés). */
  showAccount?: boolean;
}) {
  const feed = variant === "feed";
  return (
    <div
      data-email-id={email.id}
      className={cn("group relative flex items-stretch border-b border-border/60 transition-colors", selected ? "bg-primary/10" : "hover:bg-accent/40")}
    >
      <span className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: email.accountColor, opacity: email.isRead ? 0.35 : 1 }} aria-hidden />
      <button
        type="button"
        onClick={() => onSelect(email.id)}
        aria-current={selected ? "true" : undefined}
        className="flex min-h-14 min-w-0 flex-1 flex-col gap-0.5 py-2.5 pr-3 pl-4 text-left outline-none focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex items-center gap-2">
          <span className={cn("size-2 shrink-0 rounded-full", email.isRead ? "bg-transparent" : "bg-primary")} role={email.isRead ? undefined : "img"} aria-label={email.isRead ? undefined : "Non lu"} />
          <span className={cn("min-w-0 flex-1 truncate text-sm", email.isRead ? "text-muted-foreground" : "font-semibold")}>{senderLabel(email)}</span>
          {email.isStarred && <Star className="size-3.5 shrink-0 fill-warning text-warning" aria-label="Favori" role="img" />}
          {email.hasAttachments && <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-label="Pièce jointe" role="img" />}
          <time dateTime={email.receivedAt} className={cn("shrink-0 text-xs tabular-nums", email.isRead ? "text-muted-foreground" : "font-semibold text-foreground")}>{shortDate(email.receivedAt)}</time>
        </span>
        <span className="flex items-center gap-2 pl-4">
          <span className={cn("min-w-0 flex-1 text-sm", feed ? "line-clamp-2 break-words" : "truncate", email.isRead ? "text-muted-foreground" : "font-medium text-foreground")}>{email.subject}</span>
          <PriorityBadge priority={email.priority} />
          <WorkflowChip workflow={email.workflow} />
        </span>
        <span className="flex items-center gap-2 pl-4 text-xs leading-[18px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{email.summary}</span>
          {showAccount && (
            <span className="flex max-w-[38%] shrink-0 items-center gap-1">
              <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: email.accountColor }} aria-hidden />
              <span className="truncate">{email.accountLabel}</span>
            </span>
          )}
        </span>
      </button>

      <QuickActions
        email={email}
        className={
          feed
            ? "hidden shrink-0 self-center pr-2 md:flex"
            : "invisible absolute right-2 bottom-1.5 rounded-lg border border-border bg-popover p-0.5 shadow-md group-hover:visible group-has-[:focus-visible]:visible pointer-coarse:hidden"
        }
      />
    </div>
  );
});
