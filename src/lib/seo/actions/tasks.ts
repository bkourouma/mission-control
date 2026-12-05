/**
 * Service des tâches du plan d'actions SEO (F9) pour UN site : toute lecture et toute écriture filtre sur `siteId`, une
 * tâche d'un autre site est introuvable (404). Les entrées sont déjà validées par zod côté route ; ici on ne contrôle que ce
 * qui touche la base (appartenance, limite, doublons). Rien de Prisma ne sort de ce fichier : les routes reçoivent des DTO.
 */
import type { Prisma, SeoIdea, SeoTask } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import type { OpportunityContext } from "@/lib/seo/actions/opportunity";
import { breakdownOfRow, loadOpportunityContext } from "@/lib/seo/actions/opportunity-context";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import {
  IDEA_PRIORITIES,
  IDEA_SOURCES,
  IDEA_STATUSES,
  IDEA_TYPES,
  TASK_PRIORITIES,
  TASK_SOURCE_KINDS,
  TASK_STATUSES,
  TASK_TYPES,
  nextCompletedAt,
  parseIdeaRationale,
  taskFromAlert,
  taskFromIdea,
  type IdeaPriority,
  type IdeaSource,
  type IdeaStatus,
  type IdeaToTask,
  type IdeaType,
  type SeoIdeaDto,
  type SeoTaskDto,
  type TaskCreate,
  type TaskListQuery,
  type TaskPriority,
  type TaskSourceKind,
  type TaskStatus,
  type TaskType,
  type TaskUpdate,
} from "@/lib/seo/actions/types";
import { ALERT_SEVERITIES, type AlertSeverity } from "@/lib/seo/alerts/types";

type Db = Prisma.TransactionClient | typeof prisma;

/** Nombre maximal de tâches par site (contrôle applicatif : la base ne l'impose pas). */
export const MAX_TASKS_PER_SITE = 2000;

const PRIORITY_RANK: Record<TaskPriority, number> = { LOW: 0, NORMAL: 1, HIGH: 2, URGENT: 3 };

/** Valeur d'une colonne texte si elle fait partie de la liste, sinon le repli (ligne écrite à la main ou par une version plus récente). */
function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function toTaskDto(row: SeoTask): SeoTaskDto {
  return {
    id: row.id,
    siteId: row.siteId,
    title: row.title,
    description: row.description,
    type: oneOf<TaskType>(row.type, TASK_TYPES, "other"),
    assignee: row.assignee,
    dueDate: row.dueDate,
    priority: oneOf<TaskPriority>(row.priority, TASK_PRIORITIES, "NORMAL"),
    status: oneOf<TaskStatus>(row.status, TASK_STATUSES, "TODO"),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    sourceKind: oneOf<TaskSourceKind>(row.sourceKind, TASK_SOURCE_KINDS, "manual"),
    sourceId: row.sourceId,
    page: row.page,
    keyword: row.keyword,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** DTO d'une idée. Avec `ctx` (objectifs et courbe du site), la décomposition du score est recalculée ; sans, elle vaut null. */
export function toIdeaDto(row: SeoIdea, ctx?: OpportunityContext): SeoIdeaDto {
  return {
    id: row.id,
    siteId: row.siteId,
    type: oneOf<IdeaType>(row.type, IDEA_TYPES, "strategy"),
    source: oneOf<IdeaSource>(row.source, IDEA_SOURCES, "audit"),
    page: row.page,
    keyword: row.keyword,
    title: row.title,
    rationale: parseIdeaRationale(row.rationale),
    priority: oneOf<IdeaPriority>(row.priority, IDEA_PRIORITIES, "medium"),
    status: oneOf<IdeaStatus>(row.status, IDEA_STATUSES, "NEW"),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    opportunityScore: row.opportunityScore ?? null,
    opportunity: ctx ? breakdownOfRow(row, ctx) : null,
  };
}

/** Tâches non faites d'abord, par échéance croissante (sans échéance en dernier), puis priorité décroissante, puis création. */
function compareTasks(a: SeoTaskDto, b: SeoTaskDto): number {
  const done = Number(a.status === "DONE") - Number(b.status === "DONE");
  if (done !== 0) return done;
  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1;
    if (b.dueDate === null) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  const prio = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
  if (prio !== 0) return prio;
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

export async function listTasks(siteId: string, query: TaskListQuery): Promise<SeoTaskDto[]> {
  // Au plus MAX_TASKS_PER_SITE lignes par site : le tri se fait en mémoire, la limite s'applique après.
  const rows = await prisma.seoTask.findMany({
    where: {
      siteId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
    },
    take: MAX_TASKS_PER_SITE + 100,
  });
  return rows.map(toTaskDto).sort(compareTasks).slice(0, query.limit);
}

export async function getTask(siteId: string, id: string): Promise<SeoTaskDto> {
  const row = await prisma.seoTask.findFirst({ where: { id, siteId } });
  if (!row) throw notFound("Tâche");
  return toTaskDto(row);
}

async function assertRoomForTask(db: Db, siteId: string): Promise<void> {
  const count = await db.seoTask.count({ where: { siteId } });
  if (count >= MAX_TASKS_PER_SITE) {
    throw new HttpError(409, `Ce site compte déjà ${MAX_TASKS_PER_SITE} tâches : supprimez-en avant d'en créer de nouvelles.`);
  }
}

async function insertTask(db: Db, siteId: string, input: TaskCreate, now: Date): Promise<SeoTask> {
  await assertRoomForTask(db, siteId);
  const completedAt = nextCompletedAt({ from: "TODO", to: input.status, completedAt: null, now });
  return db.seoTask.create({
    data: {
      siteId,
      title: input.title,
      description: input.description ?? null,
      type: input.type,
      assignee: input.assignee ?? null,
      dueDate: input.dueDate ?? null,
      priority: input.priority,
      status: input.status,
      completedAt: completedAt ? new Date(completedAt) : null,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId ?? null,
      page: input.page ?? null,
      keyword: input.keyword ?? null,
    },
  });
}

/** Création libre (route) : l'origine est toujours « manual », celle fournie par le client est ignorée. */
export async function createTask(siteId: string, input: TaskCreate, now: Date = new Date()): Promise<SeoTaskDto> {
  return toTaskDto(await insertTask(prisma, siteId, { ...input, sourceKind: "manual", sourceId: null }, now));
}

export async function updateTask(siteId: string, id: string, input: TaskUpdate, now: Date = new Date()): Promise<SeoTaskDto> {
  const current = await prisma.seoTask.findFirst({ where: { id, siteId } });
  if (!current) throw notFound("Tâche");
  const from = oneOf<TaskStatus>(current.status, TASK_STATUSES, "TODO");
  const completedAt = nextCompletedAt({
    from,
    to: input.status ?? from,
    completedAt: current.completedAt ? current.completedAt.toISOString() : null,
    now,
  });
  const row = await prisma.seoTask.update({
    where: { id: current.id },
    data: {
      title: input.title,
      description: input.description,
      type: input.type,
      assignee: input.assignee,
      dueDate: input.dueDate,
      priority: input.priority,
      status: input.status,
      page: input.page,
      keyword: input.keyword,
      completedAt: completedAt ? new Date(completedAt) : null,
    },
  });
  return toTaskDto(row);
}

export async function deleteTask(siteId: string, id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const task = await tx.seoTask.findFirst({ where: { id, siteId } });
    if (!task) throw notFound("Tâche");
    await tx.seoTask.delete({ where: { id: task.id } });
    // Une tâche née d'une idée : l'idée redevient disponible (à écarter ou à transformer de nouveau).
    if (task.sourceKind === "idea" && task.sourceId) {
      await tx.seoIdea.updateMany({ where: { id: task.sourceId, siteId, status: "TASKED" }, data: { status: "NEW" } });
    }
  });
}

/**
 * Transforme une idée en tâche : la tâche et le passage de l'idée à « TASKED » se font dans une seule transaction.
 * Une idée écartée est acceptée (elle devient « TASKED ») ; une idée déjà transformée est refusée (409).
 */
export async function createTaskFromIdea(
  siteId: string,
  ideaId: string,
  options: IdeaToTask = {},
  now: Date = new Date(),
): Promise<{ task: SeoTaskDto; idea: SeoIdeaDto }> {
  const ctx = await loadOpportunityContext(siteId);
  return prisma.$transaction(async (tx) => {
    const idea = await tx.seoIdea.findFirst({ where: { id: ideaId, siteId } });
    if (!idea) throw notFound("Idée");
    if (idea.status === "TASKED") throw new HttpError(409, "Cette idée est déjà transformée en tâche.");
    const task = await insertTask(tx, siteId, taskFromIdea(toIdeaDto(idea), options), now);
    const updated = await tx.seoIdea.update({ where: { id: idea.id }, data: { status: "TASKED" } });
    return { task: toTaskDto(task), idea: toIdeaDto(updated, ctx) };
  });
}

/** Tâche non faite déjà liée à cette origine, s'il y en a une (idempotence douce des conversions). */
async function findOpenTaskFor(db: Db, siteId: string, sourceKind: TaskSourceKind, sourceId: string): Promise<SeoTask | null> {
  return db.seoTask.findFirst({ where: { siteId, sourceKind, sourceId, status: { not: "DONE" } }, orderBy: { createdAt: "asc" } });
}

const AUDIT_SEVERITY_TO_PRIORITY: Record<string, TaskPriority> = { ERROR: "HIGH", WARNING: "NORMAL", NOTICE: "LOW" };
const FALLBACK_AUDIT_TITLE = "Problème d'audit";
const CUSTOM_CHECK_PREFIX = "custom:";

/**
 * Transforme un problème d'audit en tâche technique. Le problème doit appartenir à un audit du site. Si une tâche non faite
 * existe déjà pour ce problème, elle est renvoyée telle quelle (`created: false`).
 */
export async function createTaskFromAuditIssue(
  siteId: string,
  issueId: number,
  options: IdeaToTask = {},
  now: Date = new Date(),
): Promise<{ task: SeoTaskDto; created: boolean }> {
  const issue = await prisma.auditIssue.findFirst({
    where: { id: issueId, audit: { siteId } },
    include: { page: { select: { url: true } } },
  });
  if (!issue) throw notFound("Problème d'audit");

  const sourceId = String(issue.id);
  let label = FALLBACK_AUDIT_TITLE;
  let howToFix: string | null = null;
  if (issue.checkId.startsWith(CUSTOM_CHECK_PREFIX)) {
    const custom = await prisma.siteCustomCheck.findFirst({ where: { id: issue.checkId.slice(CUSTOM_CHECK_PREFIX.length), siteId }, select: { name: true } });
    if (custom?.name.trim()) label = custom.name.trim();
  } else {
    const check = getCheck(issue.checkId);
    if (check) {
      label = check.label;
      howToFix = check.howToFix;
    }
  }
  const url = issue.page?.url ?? null;
  const description = [howToFix ? `Comment corriger : ${howToFix}` : null, url ? `Page concernée : ${url}` : null].filter(Boolean).join("\n\n");

  const input: TaskCreate = {
    title: label.slice(0, 200),
    description: description || null,
    type: "technical",
    assignee: options.assignee ?? null,
    dueDate: options.dueDate ?? null,
    priority: options.priority ?? AUDIT_SEVERITY_TO_PRIORITY[issue.severity] ?? "NORMAL",
    status: "TODO",
    sourceKind: "audit_issue",
    sourceId,
    page: url,
    keyword: null,
  };
  // Lecture de l'existant et insertion dans une même transaction : un double clic ne crée qu'une tâche.
  return prisma.$transaction(async (tx) => {
    const existing = await findOpenTaskFor(tx, siteId, "audit_issue", sourceId);
    if (existing) return { task: toTaskDto(existing), created: false };
    return { task: toTaskDto(await insertTask(tx, siteId, input, now)), created: true };
  });
}

/** Transforme une alerte SEO du site en tâche ; même idempotence douce que pour un problème d'audit. */
export async function createTaskFromAlert(
  siteId: string,
  alertId: string,
  options: IdeaToTask = {},
  now: Date = new Date(),
): Promise<{ task: SeoTaskDto; created: boolean }> {
  const alert = await prisma.seoAlert.findFirst({ where: { id: alertId, siteId } });
  if (!alert) throw notFound("Alerte");

  const severity = oneOf<AlertSeverity>(alert.severity, ALERT_SEVERITIES, "warning");
  const base = taskFromAlert({ id: alert.id, title: alert.title, severity, subject: alert.subject });
  const input: TaskCreate = {
    ...base,
    assignee: options.assignee ?? base.assignee,
    dueDate: options.dueDate ?? base.dueDate,
    priority: options.priority ?? base.priority,
  };
  return prisma.$transaction(async (tx) => {
    const existing = await findOpenTaskFor(tx, siteId, "alert", alert.id);
    if (existing) return { task: toTaskDto(existing), created: false };
    return { task: toTaskDto(await insertTask(tx, siteId, input, now)), created: true };
  });
}
