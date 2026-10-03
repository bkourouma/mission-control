import type { ClaudeSession, ClaudeSessionEvent } from "@/generated/prisma/client";
import { redactSecrets } from "@/lib/claude-run-events";
import { cloudKey, cloudSessionState, localSessionState } from "@/lib/claude-session-state";
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { repoKey, shortRepoName } from "@/lib/repos";
import type { RepoIngest, SessionReport } from "@/lib/schemas";
import type { RunEventDto, SessionDetailDto, SessionDto, SessionsListDto } from "@/lib/types";

/** Événements rendus par requête au navigateur (il rappelle avec `after` tant qu'il en reste). */
export const SESSION_EVENTS_PAGE_SIZE = 500;
/** Au-delà, les plus anciens événements d'une session sont supprimés (protège la base d'une session fleuve). */
export const MAX_EVENTS_PER_SESSION = 20_000;
/** Sessions locales listées : celles qui ont bougé depuis ce délai, ou qui sont encore ouvertes. */
export const LOCAL_WINDOW_MS = 3 * 86_400_000;
/** Sessions cloud listées : activité GitHub depuis ce délai. */
export const CLOUD_WINDOW_MS = 14 * 86_400_000;
const LIST_LIMIT = 80;

type Row = ClaudeSession & { project: { name: string } | null };
const include = { project: { select: { name: true } } } as const;

export function toSessionDto(s: Row, now: Date = new Date()): SessionDto {
  const local = s.source === "LOCAL";
  return {
    id: s.id,
    source: s.source,
    projectId: s.projectId,
    projectName: s.project?.name ?? null,
    repo: s.repo,
    title: s.title,
    branch: s.branch,
    lastActivityAt: s.lastActivityAt?.toISOString() ?? null,
    localState: local ? localSessionState(s, now) : null,
    cwd: s.cwd,
    host: s.host,
    entrypoint: s.entrypoint,
    model: s.model,
    eventCount: s.eventCount,
    lastText: s.lastText,
    startedAt: s.startedAt?.toISOString() ?? null,
    lastSeenAt: s.lastSeenAt?.toISOString() ?? null,
    cloudState: local ? null : cloudSessionState(s, now),
    prNumber: s.prNumber,
    prUrl: s.prUrl,
    sessionUrl: s.sessionUrl,
  };
}

const toEventDto = (e: ClaudeSessionEvent): RunEventDto => ({
  seq: e.seq,
  kind: e.kind as RunEventDto["kind"],
  tool: e.tool,
  toolUseId: e.toolUseId,
  title: e.title,
  detail: e.detail,
  isError: e.isError,
  at: e.at.toISOString(),
});

// ── Rapprochement avec les projets ────────────────────────────

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? "";

/**
 * Projet d'une session : d'abord le dépôt (déduit du `git remote` par l'agent), à défaut le nom du dossier de travail
 * s'il porte exactement le nom d'un dépôt suivi. Un dépôt qu'aucun projet ne suit laisse `projectId` à null.
 */
export async function resolveProject(repo: string | null | undefined, cwd?: string | null): Promise<{ projectId: string | null; repo: string | null }> {
  const tracked = await prisma.projectRepo.findMany({ select: { fullName: true, projectId: true } });
  if (repo) {
    const hit = tracked.find((t) => repoKey(t.fullName) === repoKey(repo));
    return { projectId: hit?.projectId ?? null, repo: hit?.fullName ?? repo };
  }
  const dir = cwd ? baseName(cwd).toLowerCase() : "";
  const hit = dir ? tracked.find((t) => shortRepoName(t.fullName).toLowerCase() === dir) : undefined;
  return { projectId: hit?.projectId ?? null, repo: hit?.fullName ?? null };
}

// ── Côté dashboard ────────────────────────────────────────────

export async function listSessions(projectId?: string, now: Date = new Date()): Promise<SessionsListDto> {
  const scope = projectId ? { projectId } : {};
  const [local, cloud, agent] = await Promise.all([
    prisma.claudeSession.findMany({
      where: { ...scope, source: "LOCAL", OR: [{ live: true }, { lastActivityAt: { gte: new Date(now.getTime() - LOCAL_WINDOW_MS) } }] },
      include,
      orderBy: [{ live: "desc" }, { lastActivityAt: "desc" }],
      take: LIST_LIMIT,
    }),
    prisma.claudeSession.findMany({
      where: { ...scope, source: "CLOUD", lastActivityAt: { gte: new Date(now.getTime() - CLOUD_WINDOW_MS) } },
      include,
      orderBy: { lastActivityAt: "desc" },
      take: LIST_LIMIT,
    }),
    prisma.claudeSession.aggregate({ where: { source: "LOCAL" }, _max: { lastSeenAt: true } }),
  ]);
  return { local: local.map((s) => toSessionDto(s, now)), cloud: cloud.map((s) => toSessionDto(s, now)), agentLastSeenAt: agent._max.lastSeenAt?.toISOString() ?? null };
}

/** Une session locale et ses événements après `after` (0 = depuis le début). */
export async function getSession(id: string, after = 0): Promise<SessionDetailDto> {
  const session = await prisma.claudeSession.findUnique({ where: { id }, include });
  if (!session) throw notFound("Session");
  const events = await prisma.claudeSessionEvent.findMany({ where: { sessionId: id, seq: { gt: after } }, orderBy: { seq: "asc" }, take: SESSION_EVENTS_PAGE_SIZE });
  return { session: toSessionDto(session), events: events.map(toEventDto) };
}

// ── Côté agent du PC (jeton d'ingestion) ──────────────────────

/** Où en est le serveur pour chaque session locale : l'agent reprend la lecture de ces transcripts à cet octet. */
export async function sessionCursors(): Promise<Record<string, number>> {
  const rows = await prisma.claudeSession.findMany({ where: { source: "LOCAL" }, select: { externalId: true, cursor: true }, orderBy: { lastActivityAt: "desc" }, take: 500 });
  return Object.fromEntries(rows.map((r) => [r.externalId, r.cursor]));
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * Rapport de l'agent : métadonnées de chaque session + nouveaux événements (numérotés ici, jamais par l'agent).
 * Les événements ne sont acceptés que s'ils partent de l'octet où en est le serveur (`fromCursor`) : un envoi rejoué
 * ou une réponse perdue ne crée donc jamais de doublon. Renvoie, par session, l'octet où en est le serveur.
 */
export async function recordSessionReport(report: SessionReport, now: Date = new Date()): Promise<Record<string, number>> {
  const cursors: Record<string, number> = {};
  for (const s of report.sessions) {
    const where = { source_externalId: { source: "LOCAL" as const, externalId: s.sessionId } };
    const { projectId, repo } = await resolveProject(s.repo, s.cwd);
    cursors[s.sessionId] = await prisma.$transaction(async (tx) => {
      const existing = await tx.claudeSession.findUnique({ where });
      const base = existing ?? (await tx.claudeSession.create({ data: { source: "LOCAL", externalId: s.sessionId, title: "Session Claude" } }));

      if (s.reset) await tx.claudeSessionEvent.deleteMany({ where: { sessionId: base.id } });
      const accepted = !existing || s.reset || s.fromCursor === undefined || s.fromCursor === base.cursor;
      const baseCount = s.reset ? 0 : base.eventCount;
      const rows = accepted ? s.events : [];

      if (rows.length) {
        await tx.claudeSessionEvent.createMany({
          data: rows.map((e, i) => ({
            sessionId: base.id,
            seq: baseCount + i + 1,
            kind: e.kind,
            tool: e.tool ?? null,
            toolUseId: e.toolUseId ?? null,
            title: redactSecrets(e.title),
            detail: e.detail ? redactSecrets(e.detail) : null,
            isError: e.isError,
            at: e.at && e.at.getTime() <= now.getTime() + 60_000 ? e.at : now,
          })),
        });
      }
      const eventCount = baseCount + rows.length;
      if (eventCount > MAX_EVENTS_PER_SESSION) await tx.claudeSessionEvent.deleteMany({ where: { sessionId: base.id, seq: { lte: eventCount - MAX_EVENTS_PER_SESSION } } });

      const lastText = [...rows].reverse().find((e) => e.kind === "text");
      const cursor = accepted && s.cursor !== undefined ? s.cursor : s.reset ? 0 : base.cursor;
      const activity = s.lastActivityAt && (!base.lastActivityAt || s.lastActivityAt > base.lastActivityAt) ? s.lastActivityAt : base.lastActivityAt;

      await tx.claudeSession.update({
        where: { id: base.id },
        data: {
          projectId,
          repo,
          title: s.title ? redactSecrets(s.title) : existing ? undefined : s.cwd ? baseName(s.cwd) || undefined : undefined,
          branch: s.branch ?? undefined,
          cwd: s.cwd ?? undefined,
          host: report.host ?? undefined,
          entrypoint: s.entrypoint ?? undefined,
          model: s.model ?? undefined,
          live: s.live,
          startedAt: base.startedAt ?? s.startedAt ?? undefined,
          lastActivityAt: activity,
          lastSeenAt: now,
          cursor,
          eventCount,
          lastText: lastText ? clip(redactSecrets(lastText.detail ?? lastText.title).replace(/\s+/g, " ").trim(), 300) : s.reset ? null : undefined,
        },
      });
      return cursor;
    });
  }
  return cursors;
}

// ── Sessions cloud : déduites de GitHub ───────────────────────

type CloudItem = NonNullable<RepoIngest["repos"][number]["claudeSessions"]>[number];

/**
 * Enregistre ce que le relevé GitHub a vu d'un dépôt suivi (une branche = une session cloud). Un même élément rapporté
 * deux fois ne crée qu'une ligne ; ce qui n'est plus rapporté reste (l'historique ne disparaît pas parce qu'une PR est fermée).
 */
export async function recordCloudSessions(repo: { fullName: string; projectId: string }, items: readonly CloudItem[]): Promise<void> {
  for (const it of items) {
    const externalId = cloudKey(repo.fullName, it.branch);
    const common = {
      projectId: repo.projectId,
      repo: repo.fullName,
      title: redactSecrets(it.title) || it.branch,
      branch: it.branch,
      prNumber: it.prNumber ?? null,
      prState: it.prState ?? null,
      prUrl: it.prUrl ?? null,
      lastActivityAt: it.updatedAt,
    };
    await prisma.claudeSession.upsert({
      where: { source_externalId: { source: "CLOUD", externalId } },
      create: { source: "CLOUD", externalId, ...common, sessionUrl: it.sessionUrl ?? null },
      // Le lien de session ne s'efface pas : une PR modifiée à la main peut perdre la ligne qui le portait.
      update: { ...common, ...(it.sessionUrl ? { sessionUrl: it.sessionUrl } : {}) },
    });
  }
}
