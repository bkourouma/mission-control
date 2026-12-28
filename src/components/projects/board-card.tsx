"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertTriangle, CalendarDays, Ellipsis, GripVertical, Mail, Pencil } from "lucide-react";
import Link from "next/link";
import { PriorityBadge } from "@/components/email/priority-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CARD_STATUSES, isOverdue, parseDay, STATUS_META } from "@/lib/kanban";
import type { CardDto, CardStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

export const cardMenuId = (cardId: string) => `card-menu-${cardId}`;

export function CardBody({ card, onOpen, handle, menu, overlay = false }: { card: CardDto; onOpen?: () => void; handle?: React.ReactNode; menu?: React.ReactNode; overlay?: boolean }) {
  const overdue = isOverdue(card);
  const urgent = card.priority === "URGENT" || card.priority === "HIGH";
  return (
    <div
      className={cn(
        "flex items-start gap-1 rounded-lg border bg-card p-2 shadow-xs transition-colors",
        card.status === "BLOCKED" ? "border-urgent/35" : "border-border hover:border-border-strong",
        overlay && "rotate-1 cursor-grabbing shadow-xl ring-2 ring-primary",
      )}
    >
      {handle}
      <div className="min-w-0 flex-1 pt-0.5">
        <button type="button" onClick={onOpen} className="block min-h-6 w-full rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10" aria-label={`Modifier la tâche : ${card.title}`}>
          <span className={cn("block text-sm leading-snug font-medium break-words", card.status === "DONE" && "text-muted-foreground line-through")}>{card.title}</span>
          {card.description && <span className="mt-1 line-clamp-2 block text-xs break-words text-muted-foreground">{card.description}</span>}
        </button>

        {card.status === "BLOCKED" && (
          <p className="mt-1.5 flex items-start gap-1.5 rounded bg-urgent/10 p-1.5 text-xs text-urgent">
            <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{card.blocker || "Bloqué (motif non précisé)"}</span>
          </p>
        )}

        {(urgent || card.dueDate || card.email) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <PriorityBadge priority={card.priority} />
            {card.dueDate && (
              <span className={cn("inline-flex items-center gap-1", overdue ? "font-medium text-urgent" : "text-muted-foreground")}>
                <CalendarDays aria-hidden className="size-3.5" />
                <span className="sr-only">Échéance : </span>
                {format(parseDay(card.dueDate), "d MMM", { locale: fr })}
                {overdue && " · en retard"}
              </span>
            )}
            {card.email && (
              <Link href={`/inbox?open=${card.email.id}`} className="inline-flex min-w-0 items-center gap-1 rounded text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11" title={card.email.subject}>
                <Mail aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">Email lié</span>
              </Link>
            )}
          </div>
        )}
      </div>
      {menu}
    </div>
  );
}

/** `locked` : filtre actif, le déplacement est désactivé (la modification reste possible). */
export function SortableCard({ card, onOpen, onMoveTo, locked }: { card: CardDto; onOpen: () => void; onMoveTo: (status: CardStatus) => void; locked: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id, disabled: locked });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn(isDragging && "rounded-lg outline-2 outline-primary outline-dashed [&>*]:opacity-30")}>
      <CardBody
        card={card}
        onOpen={onOpen}
        handle={
          locked ? null : (
            <button
              ref={setActivatorNodeRef}
              type="button"
              aria-label={`Glisser la tâche : ${card.title}`}
              title="Glisser pour déplacer"
              className="-ml-1 flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing pointer-coarse:size-11"
              {...attributes}
              {...listeners}
            >
              <GripVertical aria-hidden className="size-4" />
            </button>
          )
        }
        menu={
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button id={cardMenuId(card.id)} variant="ghost" size="icon-sm" className="-mr-1 shrink-0" aria-label={`Actions de la tâche : ${card.title}`} />}>
              <Ellipsis aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={onOpen}>
                <Pencil aria-hidden /> Modifier la tâche
              </DropdownMenuItem>
              {!locked && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Déplacer vers</DropdownMenuLabel>
                    {CARD_STATUSES.filter((s) => s !== card.status).map((s) => (
                      <DropdownMenuItem key={s} onClick={() => onMoveTo(s)}>
                        <span aria-hidden className={cn("size-2 rounded-full", STATUS_META[s].dot)} />
                        {STATUS_META[s].label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
    </div>
  );
}
