/**
 * Démonstration de l'onglet « Tâches » : données déterministes (dates dérivées de `now`), gardées en mémoire par instance.
 * Aucun appel réseau. Les méthodes sont des fonctions de fermeture : elles restent utilisables une fois détachées de l'objet.
 */
import { ApiError } from "@/lib/api-client";
import {
  nextCompletedAt,
  taskCreateSchema,
  taskUpdateSchema,
  type SeoTaskDto,
  type TaskCreate,
  type TaskPriority,
  type TaskSourceKind,
  type TaskStatus,
  type TaskType,
  type TaskUpdate,
} from "@/lib/seo/actions/types";
import type { ActionsDemoOptions, TasksApi, TasksFilter } from "./api-types";
import { localToday } from "./tasks-logic";

const SITE_ID = "demo-site";
const DAY = 86_400_000;

interface Seed {
  title: string;
  description?: string;
  type: TaskType;
  assignee: string | null;
  /** Décalage de l'échéance en jours par rapport à aujourd'hui (négatif = passé) ; null = sans échéance. */
  due: number | null;
  priority: TaskPriority;
  status: TaskStatus;
  /** Ancienneté de la réalisation, en jours (tâches faites). */
  doneDaysAgo?: number;
  sourceKind: TaskSourceKind;
  page?: string;
  keyword?: string;
}

const SEEDS: readonly Seed[] = [
  { title: "Réécrire le titre et la description de l'article sur l'audit SEO", type: "content", assignee: "Camille", due: -5, priority: "HIGH", status: "TODO", sourceKind: "idea", page: "/blog/audit-seo", description: "Viser un titre de moins de 60 caractères avec le mot-clé en tête." },
  { title: "Corriger les redirections en chaîne du dossier /services", type: "technical", assignee: "Samuel", due: -2, priority: "URGENT", status: "DOING", sourceKind: "audit_issue", page: "/services" },
  { title: "Vérifier la chute de position sur « agence seo montréal »", type: "other", assignee: null, due: -1, priority: "NORMAL", status: "TODO", sourceKind: "alert", keyword: "agence seo montréal" },
  { title: "Planifier le calendrier éditorial du prochain trimestre", type: "strategy", assignee: "Camille", due: 1, priority: "HIGH", status: "TODO", sourceKind: "manual" },
  { title: "Couvrir les sujets manquants de la page sur le référencement local", type: "semantic", assignee: "Inès", due: 3, priority: "NORMAL", status: "DOING", sourceKind: "idea", page: "/services/referencement-local", keyword: "seo local" },
  { title: "Raccourcir le formulaire de la page des tarifs", type: "ux", assignee: "Samuel", due: 10, priority: "LOW", status: "TODO", sourceKind: "manual", page: "/tarifs" },
  { title: "Ajouter des données structurées FAQ sur les pages de services", type: "serp_features", assignee: null, due: null, priority: "NORMAL", status: "TODO", sourceKind: "idea" },
  { title: "Obtenir deux liens depuis des annuaires du secteur", type: "links", assignee: "Inès", due: null, priority: "LOW", status: "TODO", sourceKind: "manual" },
  { title: "Ajouter les balises canoniques manquantes", type: "technical", assignee: "Samuel", due: -4, priority: "HIGH", status: "DONE", doneDaysAgo: 3, sourceKind: "audit_issue" },
  { title: "Mettre à jour l'article sur le référencement mobile", type: "content", assignee: "Camille", due: -9, priority: "NORMAL", status: "DONE", doneDaysAgo: 8, sourceKind: "idea", page: "/blog/seo-mobile" },
  { title: "Définir les mots-clés prioritaires du site", type: "strategy", assignee: null, due: null, priority: "URGENT", status: "DONE", doneDaysAgo: 15, sourceKind: "manual" },
  { title: "Répondre à l'alerte de baisse de trafic organique", type: "other", assignee: "Inès", due: 5, priority: "HIGH", status: "DOING", sourceKind: "alert" },
];

/** Jour AAAA-MM-JJ décalé de `days` jours à partir d'un jour calendaire. */
function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

function firstMessage(issues: readonly { message: string }[]): string {
  return issues[0]?.message ?? "Données invalides.";
}

export function createDemoTasksApi(options: Pick<ActionsDemoOptions, "now"> = {}): TasksApi {
  const clock = () => options.now ?? new Date();
  const today = localToday(clock());
  let counter = 0;
  const nextId = () => `task-demo-${String(++counter).padStart(2, "0")}`;

  const tasks: SeoTaskDto[] = SEEDS.map((s, i) => {
    const created = new Date(clock().getTime() - (20 - i) * DAY).toISOString();
    const completedAt =
      s.status === "DONE"
        ? nextCompletedAt({ from: "TODO", to: "DONE", completedAt: null, now: new Date(clock().getTime() - (s.doneDaysAgo ?? 1) * DAY) })
        : null;
    return {
      id: nextId(),
      siteId: SITE_ID,
      title: s.title,
      description: s.description ?? null,
      type: s.type,
      assignee: s.assignee,
      dueDate: s.due === null ? null : shiftDay(today, s.due),
      priority: s.priority,
      status: s.status,
      completedAt,
      sourceKind: s.sourceKind,
      sourceId: s.sourceKind === "idea" || s.sourceKind === "audit_issue" ? `demo-source-${i + 1}` : null,
      page: s.page ?? null,
      keyword: s.keyword ?? null,
      createdAt: created,
      updatedAt: created,
    };
  });

  const copy = (t: SeoTaskDto): SeoTaskDto => ({ ...t });
  const find = (id: string): SeoTaskDto => {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new ApiError(404, "Tâche introuvable.");
    return t;
  };

  async function listTasks(filter: TasksFilter = {}): Promise<SeoTaskDto[]> {
    return tasks
      .filter((t) => (!filter.status || t.status === filter.status) && (!filter.type || t.type === filter.type) && (!filter.priority || t.priority === filter.priority))
      .map(copy);
  }

  async function createTask(input: TaskCreate): Promise<SeoTaskDto> {
    const parsed = taskCreateSchema.safeParse(input);
    if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error.issues));
    const d = parsed.data;
    const now = clock();
    const task: SeoTaskDto = {
      id: nextId(),
      siteId: SITE_ID,
      title: d.title,
      description: d.description ?? null,
      type: d.type,
      assignee: d.assignee ?? null,
      dueDate: d.dueDate ?? null,
      priority: d.priority,
      status: d.status,
      completedAt: nextCompletedAt({ from: "TODO", to: d.status, completedAt: null, now }),
      sourceKind: d.sourceKind,
      sourceId: d.sourceId ?? null,
      page: d.page ?? null,
      keyword: d.keyword ?? null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    tasks.unshift(task);
    return copy(task);
  }

  async function updateTask(taskId: string, update: TaskUpdate): Promise<SeoTaskDto> {
    const parsed = taskUpdateSchema.safeParse(update);
    if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error.issues));
    const task = find(taskId);
    const d = parsed.data;
    const now = clock();
    const status = d.status ?? task.status;
    task.completedAt = nextCompletedAt({ from: task.status, to: status, completedAt: task.completedAt, now });
    task.status = status;
    if (d.title !== undefined) task.title = d.title;
    if (d.description !== undefined) task.description = d.description;
    if (d.type !== undefined) task.type = d.type;
    if (d.assignee !== undefined) task.assignee = d.assignee;
    if (d.dueDate !== undefined) task.dueDate = d.dueDate;
    if (d.priority !== undefined) task.priority = d.priority;
    if (d.page !== undefined) task.page = d.page;
    if (d.keyword !== undefined) task.keyword = d.keyword;
    task.updatedAt = now.toISOString();
    return copy(task);
  }

  async function deleteTask(taskId: string): Promise<void> {
    find(taskId);
    tasks.splice(
      tasks.findIndex((t) => t.id === taskId),
      1,
    );
  }

  return { listTasks, createTask, updateTask, deleteTask };
}
