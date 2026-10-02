import type { Milestone, Prisma, Project, ProjectRepo } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { isOverdue, reorderIds } from "@/lib/kanban";
import { repoKey, repoUrl } from "@/lib/repos";
import type { CardStatus } from "@/lib/types";
import type { CardCreate, CardPatch, ProjectCreate, ProjectPatch } from "@/lib/schemas";
import type { CardDto, ProjectDetailDto, ProjectSummaryDto, RepoDto } from "@/lib/types";

type CardRow = Milestone & { email: { id: string; subject: string } | null };
const cardInclude = { email: { select: { id: true, subject: true } } } as const;
const repoInclude = { orderBy: [{ createdAt: "asc" }, { fullName: "asc" }] } satisfies Prisma.Project$reposArgs;
const projectInclude = { milestones: true, repos: repoInclude } satisfies Prisma.ProjectInclude;

export function toCardDto(c: CardRow): CardDto {
  return {
    id: c.id,
    projectId: c.projectId,
    title: c.title,
    description: c.description,
    status: c.status,
    priority: c.priority,
    blocker: c.blocker,
    dueDate: c.dueDate?.toISOString() ?? null,
    position: c.position,
    email: c.email,
    createdAt: c.createdAt.toISOString(),
  };
}

export function toRepoDto(r: ProjectRepo): RepoDto {
  return {
    id: r.id,
    fullName: r.fullName,
    url: repoUrl(r.fullName),
    defaultBranch: r.defaultBranch,
    lastCommit:
      r.lastCommitSha && r.lastCommitAt
        ? { sha: r.lastCommitSha, message: r.lastCommitMessage ?? "", author: r.lastCommitAuthor, at: r.lastCommitAt.toISOString() }
        : null,
    commits7d: r.commits7d,
    openPrs: r.openPrs,
    ci: r.ciStatus ? { status: r.ciStatus, url: r.ciUrl } : null,
    syncedAt: r.syncedAt?.toISOString() ?? null,
  };
}

function summarize(p: Project & { milestones: Milestone[]; repos: ProjectRepo[] }): ProjectSummaryDto {
  const now = new Date();
  const counts: Record<CardStatus, number> = { TODO: 0, DOING: 0, BLOCKED: 0, DONE: 0 };
  for (const c of p.milestones) counts[c.status]++;
  const lastCommit = p.repos.reduce<Date | null>((best, r) => (r.lastCommitAt && (!best || r.lastCommitAt > best) ? r.lastCommitAt : best), null);
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    status: p.status,
    color: p.color,
    progress: p.progress,
    counts,
    overdue: p.milestones.filter((c) => isOverdue({ status: c.status, dueDate: c.dueDate?.toISOString() ?? null }, now)).length,
    blockers: p.milestones.filter((c) => c.status === "BLOCKED").map((c) => ({ id: c.id, title: c.title, blocker: c.blocker })),
    repos: p.repos.map(toRepoDto),
    lastCommitAt: lastCommit?.toISOString() ?? null,
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** Avancement = part des cartes terminées. Sans carte, on garde la valeur existante (0 pour un nouveau projet). */
export async function recomputeProgress(projectId: string, tx: Prisma.TransactionClient | typeof prisma = prisma): Promise<void> {
  const [total, done] = await Promise.all([
    tx.milestone.count({ where: { projectId } }),
    tx.milestone.count({ where: { projectId, status: "DONE" } }),
  ]);
  await tx.project.update({ where: { id: projectId }, data: { progress: total ? Math.round((done / total) * 100) : 0 } });
}

// ── Projets ───────────────────────────────────────────────────

export async function listProjects(): Promise<ProjectSummaryDto[]> {
  const projects = await prisma.project.findMany({ include: projectInclude, orderBy: { updatedAt: "desc" } });
  return projects.map(summarize);
}

export async function getProject(id: string): Promise<ProjectDetailDto> {
  const p = await prisma.project.findUnique({
    where: { id },
    include: { milestones: { orderBy: [{ position: "asc" }, { createdAt: "asc" }], include: cardInclude }, repos: repoInclude },
  });
  if (!p) throw notFound("Projet");
  return { ...summarize(p), cards: p.milestones.map(toCardDto) };
}

/** Retire les doublons (sans tenir compte de la casse) en gardant la première écriture. */
function uniqueRepos(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const key = repoKey(n);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Un dépôt n'appartient qu'à un seul projet : refuse proprement de le « voler » à un autre. */
async function assertReposFree(tx: Prisma.TransactionClient, names: readonly string[], exceptProjectId?: string): Promise<void> {
  if (!names.length) return;
  const taken = new Map(
    (await tx.projectRepo.findMany({ include: { project: { select: { name: true } } } }))
      .filter((r) => r.projectId !== exceptProjectId)
      .map((r) => [repoKey(r.fullName), r.project.name]),
  );
  for (const name of names) {
    const owner = taken.get(repoKey(name));
    if (owner) throw new HttpError(409, `Le dépôt « ${name} » est déjà suivi par le projet « ${owner} ».`);
  }
}

export async function createProject(input: ProjectCreate): Promise<ProjectSummaryDto> {
  const repos = uniqueRepos(input.repos ?? []);
  const p = await prisma.$transaction(async (tx) => {
    await assertReposFree(tx, repos);
    return tx.project.create({
      data: {
        name: input.name,
        description: input.description || null,
        color: input.color ?? "#6366f1",
        repos: { create: repos.map((fullName) => ({ fullName })) },
      },
      include: projectInclude,
    });
  });
  return summarize(p);
}

export async function updateProject(id: string, patch: ProjectPatch): Promise<ProjectSummaryDto> {
  const { repos, ...fields } = patch;
  const p = await prisma.$transaction(async (tx) => {
    if (!(await tx.project.findUnique({ where: { id }, select: { id: true } }))) throw notFound("Projet");

    if (repos) {
      // On remplace la LISTE, pas les lignes : un dépôt conservé garde son état (dernier commit, CI…).
      const wanted = uniqueRepos(repos);
      const current = await tx.projectRepo.findMany({ where: { projectId: id } });
      const wantedKeys = new Set(wanted.map(repoKey));
      const currentKeys = new Set(current.map((r) => repoKey(r.fullName)));
      const toAdd = wanted.filter((n) => !currentKeys.has(repoKey(n)));
      await assertReposFree(tx, toAdd, id);
      await tx.projectRepo.deleteMany({ where: { id: { in: current.filter((r) => !wantedKeys.has(repoKey(r.fullName))).map((r) => r.id) } } });
      await tx.projectRepo.createMany({ data: toAdd.map((fullName) => ({ projectId: id, fullName })) });
    }

    return tx.project.update({
      where: { id },
      data: { ...fields, description: fields.description === undefined ? undefined : fields.description?.trim() || null },
      include: projectInclude,
    });
  });
  return summarize(p);
}

export async function deleteProject(id: string): Promise<void> {
  const { count } = await prisma.project.deleteMany({ where: { id } });
  if (!count) throw notFound("Projet");
}

// ── Cartes ────────────────────────────────────────────────────

/** Prochain rang libre en bas d'une colonne. */
async function endOfColumn(tx: Prisma.TransactionClient, projectId: string, status: CardStatus): Promise<number> {
  const last = await tx.milestone.findFirst({ where: { projectId, status }, orderBy: { position: "desc" }, select: { position: true } });
  return (last?.position ?? -1) + 1;
}

const cleanText = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);

export async function createCard(projectId: string, input: CardCreate): Promise<CardDto> {
  return prisma.$transaction(async (tx) => {
    if (!(await tx.project.findUnique({ where: { id: projectId }, select: { id: true } }))) throw notFound("Projet");
    const status = input.status ?? "TODO";
    const card = await tx.milestone.create({
      data: {
        projectId,
        title: input.title,
        description: cleanText(input.description) ?? null,
        status,
        priority: input.priority ?? "NORMAL",
        blocker: status === "BLOCKED" ? (cleanText(input.blocker) ?? null) : null,
        dueDate: input.dueDate ?? null,
        emailId: input.emailId ?? null,
        position: await endOfColumn(tx, projectId, status),
      },
      include: cardInclude,
    });
    await recomputeProgress(projectId, tx);
    return toCardDto(card);
  });
}

export async function updateCard(id: string, patch: CardPatch): Promise<CardDto> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.milestone.findUnique({ where: { id } });
    if (!current) throw notFound("Carte");
    const status = patch.status ?? current.status;
    const moved = status !== current.status;
    const card = await tx.milestone.update({
      where: { id },
      data: {
        title: patch.title,
        description: cleanText(patch.description),
        priority: patch.priority,
        dueDate: patch.dueDate,
        status,
        // Le motif de blocage n'a de sens que dans la colonne « Bloqué ».
        blocker: status === "BLOCKED" ? (patch.blocker === undefined ? current.blocker : cleanText(patch.blocker)) : null,
        // Changer de colonne = arriver en bas de la nouvelle colonne.
        ...(moved ? { position: await endOfColumn(tx, current.projectId, status) } : {}),
      },
      include: cardInclude,
    });
    if (moved) await recomputeProgress(current.projectId, tx);
    await tx.project.update({ where: { id: current.projectId }, data: { updatedAt: new Date() } });
    return toCardDto(card);
  });
}

/** Glisser-déposer : place la carte à `index` dans la colonne `status` et renumérote proprement les deux colonnes concernées. */
export async function moveCard(id: string, status: CardStatus, index: number): Promise<CardDto> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.milestone.findUnique({ where: { id } });
    if (!current) throw notFound("Carte");

    const target = await tx.milestone.findMany({
      where: { projectId: current.projectId, status },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true },
    });
    const ordered = reorderIds(target.map((c) => c.id), id, index);

    await tx.milestone.update({
      where: { id },
      data: { status, blocker: status === "BLOCKED" ? current.blocker : null },
    });
    for (const [position, cardId] of ordered.entries()) {
      await tx.milestone.update({ where: { id: cardId }, data: { position } });
    }
    // Colonne d'origine : on referme le « trou ».
    if (current.status !== status) {
      const source = await tx.milestone.findMany({
        where: { projectId: current.projectId, status: current.status },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { id: true },
      });
      for (const [position, card] of source.entries()) await tx.milestone.update({ where: { id: card.id }, data: { position } });
      await recomputeProgress(current.projectId, tx);
    }
    await tx.project.update({ where: { id: current.projectId }, data: { updatedAt: new Date() } });
    return toCardDto(await tx.milestone.findUniqueOrThrow({ where: { id }, include: cardInclude }));
  });
}

export async function deleteCard(id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const card = await tx.milestone.findUnique({ where: { id }, select: { projectId: true } });
    if (!card) throw notFound("Carte");
    await tx.milestone.delete({ where: { id } });
    await recomputeProgress(card.projectId, tx);
  });
}
