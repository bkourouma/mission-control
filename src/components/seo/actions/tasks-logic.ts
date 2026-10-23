/**
 * Logique pure de l'onglet « Tâches » : tri, retards, regroupement en colonnes, filtres et formulaire.
 * Les fonctions qui dépendent du jour reçoivent `today` (AAAA-MM-JJ, jour local) en paramètre.
 */
import {
  isTaskDueTomorrow,
  isTaskOverdue,
  taskCreateSchema,
  taskUpdateSchema,
  type SeoTaskDto,
  type TaskCreate,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
  type TaskUpdate,
} from "@/lib/seo/actions/types";
import type { TasksFilter } from "./api-types";

const DAY_MS = 86_400_000;

/** Jour calendaire LOCAL du navigateur (AAAA-MM-JJ), pas le jour UTC. */
export function localToday(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Nombre de jours entiers de `from` à `to` (AAAA-MM-JJ) ; négatif si `to` précède `from`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Jours de retard d'une tâche (0 si elle n'est pas en retard). */
export function overdueDays(task: Pick<SeoTaskDto, "status" | "dueDate">, today: string): number {
  if (!isTaskOverdue(task, today) || !task.dueDate) return 0;
  return daysBetween(task.dueDate, today);
}

/** « En retard de 1 jour » / « En retard de 5 jours » ; null si la tâche n'est pas en retard. */
export function overdueLabel(task: Pick<SeoTaskDto, "status" | "dueDate">, today: string): string | null {
  const n = overdueDays(task, today);
  return n > 0 ? `En retard de ${n} jour${n > 1 ? "s" : ""}` : null;
}

const DUE_FORMAT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const DUE_FORMAT_YEAR = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const DONE_FORMAT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long" });

/** « Échéance : lundi 12 octobre » (l'année n'est écrite que si elle diffère de celle d'aujourd'hui) ; « Sans échéance ». */
export function dueLabel(dueDate: string | null, today: string): string {
  if (!dueDate) return "Sans échéance";
  const d = new Date(`${dueDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "Sans échéance";
  const sameYear = dueDate.slice(0, 4) === today.slice(0, 4);
  return `Échéance : ${(sameYear ? DUE_FORMAT : DUE_FORMAT_YEAR).format(d)}`;
}

/** « Fait le 12 octobre » à partir de `completedAt` (jour UTC de l'instant, comme le marqueur des courbes). */
export function completedLabel(completedAt: string | null): string | null {
  if (!completedAt) return null;
  const d = new Date(completedAt);
  return Number.isNaN(d.getTime()) ? null : `Fait le ${DONE_FORMAT.format(d)}`;
}

/** Mention « Échéance demain » pour une tâche non faite dont l'échéance est le lendemain. */
export function dueSoonLabel(task: Pick<SeoTaskDto, "status" | "dueDate">, today: string): string | null {
  return isTaskDueTomorrow(task, today) ? "Échéance demain" : null;
}

const PRIORITY_RANK: Record<TaskPriority, number> = { LOW: 0, NORMAL: 1, HIGH: 2, URGENT: 3 };

/** Échéance croissante (sans échéance en dernier), puis priorité décroissante, puis titre et identifiant. */
function compareByDueThenPriority(a: SeoTaskDto, b: SeoTaskDto): number {
  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1;
    if (b.dueDate === null) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || a.title.localeCompare(b.title, "fr") || a.id.localeCompare(b.id);
}

/**
 * Tâches à traiter d'abord : retards, puis échéance croissante (sans échéance en dernier), puis priorité décroissante.
 * Les tâches faites passent après toutes les autres, la plus récemment terminée en tête (sans date de fin, elles suivent
 * celles qui en ont une), puis selon les mêmes critères. Une tâche faite n'est jamais en retard. Ne modifie pas l'entrée.
 */
export function sortTasks(tasks: readonly SeoTaskDto[], today: string): SeoTaskDto[] {
  return [...tasks].sort((a, b) => {
    const da = a.status === "DONE" ? 1 : 0;
    const db = b.status === "DONE" ? 1 : 0;
    if (da !== db) return da - db;
    if (da === 1) {
      if (a.completedAt !== b.completedAt) {
        if (a.completedAt === null) return 1;
        if (b.completedAt === null) return -1;
        return a.completedAt < b.completedAt ? 1 : -1;
      }
      return compareByDueThenPriority(a, b);
    }
    const oa = isTaskOverdue(a, today) ? 0 : 1;
    const ob = isTaskOverdue(b, today) ? 0 : 1;
    if (oa !== ob) return oa - ob;
    return compareByDueThenPriority(a, b);
  });
}

export function countOverdue(tasks: readonly SeoTaskDto[], today: string): number {
  return tasks.reduce((n, t) => n + (isTaskOverdue(t, today) ? 1 : 0), 0);
}

/** « 12 tâches · 3 en retard » (singulier pour 0 et 1). */
export function countsLabel(total: number, overdue: number): string {
  return `${total} tâche${total > 1 ? "s" : ""} · ${overdue} en retard`;
}

/** Colonnes du tableau : une par statut, chacune triée comme la liste. */
export function groupByStatus(tasks: readonly SeoTaskDto[], today: string): Record<TaskStatus, SeoTaskDto[]> {
  const sorted = sortTasks(tasks, today);
  return {
    TODO: sorted.filter((t) => t.status === "TODO"),
    DOING: sorted.filter((t) => t.status === "DOING"),
    DONE: sorted.filter((t) => t.status === "DONE"),
  };
}

// ─────────────────────────────────────────────────────────────
// Filtres
// ─────────────────────────────────────────────────────────────

export interface TasksFilterState {
  status: TaskStatus | "all";
  type: TaskType | "all";
  priority: TaskPriority | "all";
  overdueOnly: boolean;
}

export const DEFAULT_TASKS_FILTER: TasksFilterState = { status: "all", type: "all", priority: "all", overdueOnly: false };

/** Filtre envoyé à l'accès aux données (« En retard seulement » reste local). */
export function toApiFilter(f: Pick<TasksFilterState, "status" | "type" | "priority">): TasksFilter {
  return {
    ...(f.status !== "all" ? { status: f.status } : {}),
    ...(f.type !== "all" ? { type: f.type } : {}),
    ...(f.priority !== "all" ? { priority: f.priority } : {}),
  };
}

/** Une tâche correspond-elle au filtre envoyé à l'accès (sert à ranger une tâche tout juste créée) ? */
export function matchesApiFilter(task: SeoTaskDto, f: TasksFilter): boolean {
  return (!f.status || task.status === f.status) && (!f.type || task.type === f.type) && (!f.priority || task.priority === f.priority);
}

export function applyLocalFilter(tasks: readonly SeoTaskDto[], f: Pick<TasksFilterState, "overdueOnly">, today: string): SeoTaskDto[] {
  return f.overdueOnly ? tasks.filter((t) => isTaskOverdue(t, today)) : [...tasks];
}

/** Valeur reçue d'une liste déroulante → valeur typée, sinon « tous ». */
export function parseChoice<T extends string>(value: string, allowed: readonly T[]): T | "all" {
  return (allowed as readonly string[]).includes(value) ? (value as T) : "all";
}

// ─────────────────────────────────────────────────────────────
// Changement de statut
// ─────────────────────────────────────────────────────────────

export interface StatusAction {
  to: TaskStatus;
  label: string;
}

/** Boutons de changement de statut d'une carte, selon son statut courant. */
export function statusActions(status: TaskStatus): StatusAction[] {
  if (status === "TODO") return [{ to: "DOING", label: "Passer à : En cours" }, { to: "DONE", label: "Terminer" }];
  if (status === "DOING") return [{ to: "DONE", label: "Terminer" }, { to: "TODO", label: "Remettre à faire" }];
  return [{ to: "TODO", label: "Remettre à faire" }];
}

// ─────────────────────────────────────────────────────────────
// Présentation
// ─────────────────────────────────────────────────────────────

/** Teintes lisibles en thème sombre ; le libellé du type est toujours écrit à côté. */
export const TASK_TYPE_STYLES: Record<TaskType, string> = {
  strategy: "border-violet-500/30 bg-violet-500/15 text-violet-300",
  content: "border-sky-500/30 bg-sky-500/15 text-sky-300",
  semantic: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
  technical: "border-amber-500/30 bg-amber-500/15 text-amber-300",
  ux: "border-pink-500/30 bg-pink-500/15 text-pink-300",
  serp_features: "border-cyan-500/30 bg-cyan-500/15 text-cyan-300",
  links: "border-indigo-500/30 bg-indigo-500/15 text-indigo-300",
  other: "border-slate-500/30 bg-slate-500/15 text-slate-300",
};

export const TASK_PRIORITY_CLASSES: Record<TaskPriority, string> = {
  URGENT: "font-semibold text-urgent",
  HIGH: "font-medium text-amber-300",
  NORMAL: "text-foreground",
  LOW: "text-muted-foreground",
};

// ─────────────────────────────────────────────────────────────
// Formulaire
// ─────────────────────────────────────────────────────────────

export interface TaskFormValues {
  title: string;
  type: TaskType;
  assignee: string;
  dueDate: string;
  priority: TaskPriority;
  description: string;
}

export const EMPTY_TASK_FORM: TaskFormValues = { title: "", type: "other", assignee: "", dueDate: "", priority: "NORMAL", description: "" };

export const TITLE_MAX = 200;
export const ASSIGNEE_MAX = 80;
export const DESCRIPTION_MAX = 5000;

export function formFromTask(task: SeoTaskDto): TaskFormValues {
  return {
    title: task.title,
    type: task.type,
    assignee: task.assignee ?? "",
    dueDate: task.dueDate ?? "",
    priority: task.priority,
    description: task.description ?? "",
  };
}

export type TaskFormField = keyof TaskFormValues;
export type TaskFormErrors = Partial<Record<TaskFormField | "form", string>>;
export type TaskFormResult<T> = { ok: true; value: T } | { ok: false; errors: TaskFormErrors };

const FIELDS: readonly string[] = ["title", "type", "assignee", "dueDate", "priority", "description"];

function errorsFrom(issues: readonly { path: readonly PropertyKey[]; message: string }[]): TaskFormErrors {
  const errors: TaskFormErrors = {};
  for (const i of issues) {
    const head = i.path[0];
    const key = typeof head === "string" && FIELDS.includes(head) ? (head as TaskFormField) : "form";
    errors[key] ??= i.message;
  }
  return errors;
}

/** Texte saisi → valeur envoyée : rogné, et un champ vidé devient null. */
const orNull = (s: string): string | null => (s.trim() === "" ? null : s.trim());

/** Création : valide les valeurs du formulaire par `taskCreateSchema`. */
export function buildTaskCreate(v: TaskFormValues): TaskFormResult<TaskCreate> {
  const parsed = taskCreateSchema.safeParse({
    title: v.title,
    type: v.type,
    assignee: orNull(v.assignee),
    dueDate: orNull(v.dueDate),
    priority: v.priority,
    description: orNull(v.description),
  });
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, errors: errorsFrom(parsed.error.issues) };
}

/** Modification : ne garde que les champs changés (un champ vidé devient null) et les valide par `taskUpdateSchema`. */
export function buildTaskUpdate(task: SeoTaskDto, v: TaskFormValues): TaskFormResult<TaskUpdate> {
  const diff: Record<string, string | null> = {};
  if (v.title.trim() !== task.title) diff.title = v.title;
  if (v.type !== task.type) diff.type = v.type;
  if (orNull(v.assignee) !== task.assignee) diff.assignee = orNull(v.assignee);
  if (orNull(v.dueDate) !== task.dueDate) diff.dueDate = orNull(v.dueDate);
  if (v.priority !== task.priority) diff.priority = v.priority;
  if (orNull(v.description) !== task.description) diff.description = orNull(v.description);
  const parsed = taskUpdateSchema.safeParse(diff);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, errors: errorsFrom(parsed.error.issues) };
}
