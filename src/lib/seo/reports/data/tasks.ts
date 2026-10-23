/**
 * Résolution des blocs de la source « Plan d'actions » (SeoTask).
 *
 * Règles :
 *  - `count` : tâches créées dans la fenêtre (createdAt) ;
 *  - `done` : tâches terminées dans la fenêtre (completedAt, tâche au statut DONE) ;
 *  - `overdue` : tâches NON terminées à la fin de la fenêtre, créées avant cette fin, dont l'échéance (AAAA-MM-JJ) est
 *    antérieure à la fin de la période, ou à aujourd'hui (`ctx.now`, jour local) quand la période n'est pas encore finie.
 *    Une tâche terminée après la fin de la fenêtre comptait donc comme en retard à cette date (la comparaison avec la
 *    période précédente reste ainsi juste) ;
 *  - un statut DONE sans date de réalisation est écarté de `done` et de `overdue` (date inconnue) ;
 *  - dimensions : statut, type, priorité (libellés du plan d'actions), responsable (« Non attribuée » si vide) ; sur
 *    l'axe des dates, chaque mesure est placée à son jour naturel (création, réalisation, état du jour) ;
 *  - les titres, descriptions, pages et mots-clés des tâches ne sont jamais lus.
 */
import { prisma } from "@/lib/db";
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, TASK_TYPE_LABELS, type TaskPriority, type TaskStatus, type TaskType } from "@/lib/seo/actions/types";
import type { DataBlock } from "../types";
import { localDay, resolveEventBlock, type DayWindow, type EventSpec } from "./common";
import type { ResolveContext, ResolvedDataBlock } from "./types";

/** Ce qui est lu d'une tâche. */
export interface TaskItem {
  type: string;
  assignee: string | null;
  priority: string;
  status: string;
  dueDate: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

export const UNASSIGNED_LABEL = "Non attribuée";

const inWindow = (d: Date | null, w: DayWindow): boolean => d !== null && d >= w.start && d < w.end;

/** Valeur d'une mesure de tâches pour ces tâches sur cette fenêtre (fonction pure). `today` = jour local de `ctx.now`. */
export function taskMeasure(measure: string, items: TaskItem[], w: DayWindow, today: string): number {
  const limit = w.period.end < today ? w.period.end : today;
  let n = 0;
  for (const t of items) {
    const done = t.status === "DONE";
    if (measure === "count") {
      if (inWindow(t.createdAt, w)) n++;
    } else if (measure === "done") {
      if (done && inWindow(t.completedAt, w)) n++;
    } else if (measure === "overdue") {
      if (t.createdAt >= w.end || t.dueDate === null || !(t.dueDate < limit)) continue;
      if (done && t.completedAt === null) continue; // date de réalisation inconnue
      if (done && t.completedAt !== null && t.completedAt < w.end) continue; // déjà terminée à cette date
      n++;
    }
  }
  return n;
}

const taskSpec: EventSpec<TaskItem> = {
  emptyNote: "Aucune tâche sur cette période.",
  async load(ctx, windows) {
    const minStart = new Date(Math.min(...windows.map((w) => w.start.getTime())));
    const maxEnd = new Date(Math.max(...windows.map((w) => w.end.getTime())));
    return prisma.seoTask.findMany({
      where: {
        siteId: ctx.siteId,
        createdAt: { lt: maxEnd },
        // Une tâche terminée avant le début de toutes les fenêtres ne peut plus compter.
        OR: [{ status: { not: "DONE" } }, { completedAt: null }, { completedAt: { gte: minStart } }],
      },
      select: { type: true, assignee: true, priority: true, status: true, dueDate: true, createdAt: true, completedAt: true },
    });
  },
  measure: (measure, items, w, ctx) => taskMeasure(measure, items, w, localDay(ctx.now)),
  groupLabel(dimension, item) {
    if (dimension === "status") return TASK_STATUS_LABELS[item.status as TaskStatus] ?? item.status;
    if (dimension === "type") return TASK_TYPE_LABELS[item.type as TaskType] ?? item.type;
    if (dimension === "priority") return TASK_PRIORITY_LABELS[item.priority as TaskPriority] ?? item.priority;
    return item.assignee?.trim() ? item.assignee.trim() : UNASSIGNED_LABEL;
  },
};

export async function resolveTasksBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  return resolveEventBlock(block, ctx, taskSpec);
}
