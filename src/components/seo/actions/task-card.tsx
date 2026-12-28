"use client";

import { ArrowDown, ArrowUp, CircleAlert, Minus, Pencil, Trash2 } from "lucide-react";
import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  TASK_PRIORITY_LABELS,
  TASK_SOURCE_KIND_LABELS,
  TASK_STATUS_LABELS,
  TASK_TYPE_LABELS,
  isTaskOverdue,
  type SeoTaskDto,
  type TaskStatus,
  type TaskType,
} from "@/lib/seo/actions/types";
import { cn } from "@/lib/utils";
import { TASK_PRIORITY_VARIANTS, completedLabel, dueLabel, dueSoonLabel, overdueLabel, statusActions } from "./tasks-logic";

/** Pastille de type : neutre, le libellé suffit. */
export function TaskTypeBadge({ type }: { type: TaskType }) {
  return <Badge variant="outline">{TASK_TYPE_LABELS[type]}</Badge>;
}

const PRIORITY_ICONS = { URGENT: CircleAlert, HIGH: ArrowUp, NORMAL: Minus, LOW: ArrowDown } as const;

export interface TaskCardProps {
  task: SeoTaskDto;
  /** Jour local AAAA-MM-JJ ; null avant le montage (aucun retard n'est alors affiché). */
  today: string | null;
  /** Une action est en cours sur cette tâche. */
  busy?: boolean;
  /** La suppression confirmée est partie et attend sa réponse. */
  deleting?: boolean;
  /** Dans le tableau, le statut est déjà donné par la colonne. */
  showStatus?: boolean;
  onChangeStatus?: (task: SeoTaskDto, to: TaskStatus) => void;
  onEdit?: (task: SeoTaskDto) => void;
  onDelete?: (task: SeoTaskDto) => void;
}

/** Carte d'une tâche. Un retard est signalé par le fond et la bordure « urgent » ET par la mention écrite. */
export function TaskCard({ task, today, busy = false, deleting = false, showStatus = true, onChangeStatus, onEdit, onDelete }: TaskCardProps) {
  const uid = useId();
  const overdue = today !== null && isTaskOverdue(task, today);
  const lateText = today !== null ? overdueLabel(task, today) : null;
  const soonText = today !== null ? dueSoonLabel(task, today) : null;
  const done = completedLabel(task.completedAt);
  const PriorityIcon = PRIORITY_ICONS[task.priority];

  return (
    <li
      id={`tache-${task.id}`}
      data-overdue={overdue ? "true" : undefined}
      className={cn("min-w-0 rounded-xl border p-3 sm:p-4", overdue ? "border-urgent/60 bg-urgent/10" : "border-border bg-card")}
    >
      <article aria-labelledby={`${uid}-t`} className="flex min-w-0 flex-col gap-3">
        <header className="flex min-w-0 flex-col gap-2">
          <h3 id={`${uid}-t`} className={cn("type-card-title break-words", task.status === "DONE" ? "text-muted-foreground" : "text-foreground")}>
            {task.title}
          </h3>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <Badge variant={TASK_PRIORITY_VARIANTS[task.priority]}>
              <PriorityIcon data-icon="inline-start" aria-hidden />
              Priorité : {TASK_PRIORITY_LABELS[task.priority]}
            </Badge>
            <TaskTypeBadge type={task.type} />
            {showStatus ? <span className="text-xs text-muted-foreground">Statut : {TASK_STATUS_LABELS[task.status]}</span> : null}
          </div>
        </header>

        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
          <span>{dueLabel(task.dueDate, today ?? "")}</span>
          {lateText ? (
            <span className="inline-flex items-center gap-1 font-semibold text-urgent">
              <CircleAlert className="size-4" aria-hidden />
              {lateText}
            </span>
          ) : null}
          {soonText ? <span className="font-medium text-warning">{soonText}</span> : null}
          {done ? <span className="text-success">{done}</span> : null}
        </p>

        {task.description ? <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{task.description}</p> : null}

        <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
          <div className="flex gap-1">
            <dt>Responsable :</dt>
            <dd className="break-words text-foreground">{task.assignee ?? "Non attribué"}</dd>
          </div>
          <div className="flex gap-1">
            <dt>Origine :</dt>
            <dd className="text-foreground">{TASK_SOURCE_KIND_LABELS[task.sourceKind]}</dd>
          </div>
          {task.page ? (
            <div className="flex min-w-0 gap-1">
              <dt>Page :</dt>
              <dd className="min-w-0 break-all text-foreground">{task.page}</dd>
            </div>
          ) : null}
          {task.keyword ? (
            <div className="flex min-w-0 gap-1">
              <dt>Mot-clé :</dt>
              <dd className="min-w-0 break-words text-foreground">{task.keyword}</dd>
            </div>
          ) : null}
        </dl>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {statusActions(task.status).map((a) => (
            <Button
              key={a.to}
              type="button"
              size="sm"
              variant={a.to === "DONE" ? "secondary" : "outline"}
              disabled={busy || !onChangeStatus}
              aria-label={`${a.label} : ${task.title}`}
              onClick={() => onChangeStatus?.(task, a.to)}
            >
              {a.label}
            </Button>
          ))}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="ghost" disabled={busy || !onEdit} aria-label={`Modifier la tâche : ${task.title}`} onClick={() => onEdit?.(task)}>
              <Pencil aria-hidden />
              Modifier
            </Button>
            <Button type="button" size="sm" variant="ghost" loading={deleting} disabled={busy || !onDelete} aria-label={`${deleting ? "Suppression en cours" : "Supprimer la tâche"} : ${task.title}`} onClick={() => onDelete?.(task)}>
              <Trash2 aria-hidden />
              {deleting ? "Suppression…" : "Supprimer"}
            </Button>
          </span>
        </div>
      </article>
    </li>
  );
}
