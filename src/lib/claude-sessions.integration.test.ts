import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AGENT_STALE_MS, cloudKey, cloudSessionState, extractSessionUrl, isRelayBranch, localSessionState, WORKING_MS } from "@/lib/claude-session-state";
import { repoIngestSchema, sessionReportSchema } from "@/lib/schemas";

/**
 * Sessions Claude (PC et cloud) contre une VRAIE base SQLite temporaire (migrations réelles appliquées) :
 * numérotation des événements, reprise sans doublon, rapprochement avec les projets, listes, états.
 */

let dir: string;
type Mod = typeof import("@/lib/claude-sessions");
type Db = typeof import("@/lib/db");
let sessions: Mod;
let db: Db;
let projectId: string;

const REPO = "bkourouma/immotopia";
const SID = "11111111-2222-3333-4444-555555555555";
const NOW = new Date("2026-10-03T12:00:00Z");
const at = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-sessions-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sessions = await import("@/lib/claude-sessions");
  projectId = (await db.prisma.project.create({ data: { name: "Immotopia", repos: { create: [{ fullName: REPO }, { fullName: "bkourouma/UKAN" }] } } })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ev = (kind: string, title: string, extra: Record<string, unknown> = {}) => ({ kind, title, isError: false, ...extra });
const report = (over: Record<string, unknown> = {}, events: unknown[] = []) =>
  sessionReportSchema.parse({ host: "PC", sessions: [{ sessionId: SID, cwd: "D:\\APP\\Immobillier", repo: REPO, title: "Données de test", branch: "main", entrypoint: "claude-desktop", model: "claude-sonnet-5-5", live: true, lastActivityAt: at(0), events, ...over }] });

describe("états (purs)", () => {
  const base = { live: true, lastSeenAt: NOW, lastActivityAt: NOW };
  it("session locale : travaille / ouverte / fermée / état inconnu", () => {
    expect(localSessionState(base, NOW)).toBe("WORKING");
    expect(localSessionState({ ...base, lastActivityAt: new Date(NOW.getTime() - WORKING_MS - 1000) }, NOW)).toBe("IDLE");
    expect(localSessionState({ ...base, lastActivityAt: null }, NOW)).toBe("IDLE");
    expect(localSessionState({ ...base, live: false }, NOW)).toBe("ENDED");
    // L'agent s'est tu : « en cours » ne veut plus rien dire, mieux vaut l'écrire.
    expect(localSessionState({ ...base, lastSeenAt: new Date(NOW.getTime() - AGENT_STALE_MS - 1000) }, NOW)).toBe("OFFLINE");
    expect(localSessionState({ ...base, lastSeenAt: null }, NOW)).toBe("OFFLINE");
    expect(localSessionState({ live: false, lastSeenAt: null, lastActivityAt: null }, NOW)).toBe("ENDED");
  });
  it("session cloud : jamais « en cours », seulement ce que GitHub montre", () => {
    expect(cloudSessionState({ prState: "MERGED", lastActivityAt: NOW }, NOW)).toBe("MERGED");
    expect(cloudSessionState({ prState: "CLOSED", lastActivityAt: NOW }, NOW)).toBe("CLOSED");
    expect(cloudSessionState({ prState: "OPEN", lastActivityAt: new Date(NOW.getTime() - 5 * 60_000) }, NOW)).toBe("RECENT");
    expect(cloudSessionState({ prState: "OPEN", lastActivityAt: new Date(NOW.getTime() - 3 * 3600_000) }, NOW)).toBe("OPEN_PR");
    expect(cloudSessionState({ prState: null, lastActivityAt: new Date(NOW.getTime() - 3 * 3600_000) }, NOW)).toBe("BRANCH");
    expect(cloudSessionState({ prState: null, lastActivityAt: null }, NOW)).toBe("BRANCH");
  });
  it("lien de session et branches du relais", () => {
    expect(extractSessionUrl("Résumé\nhttps://claude.ai/code/session_01AbC_dEf\nfin")).toBe("https://claude.ai/code/session_01AbC");
    expect(extractSessionUrl("https://claude.ai/code/autre")).toBeNull();
    expect(extractSessionUrl(null)).toBeNull();
    expect(isRelayBranch("claude/issue-12")).toBe(true);
    expect(isRelayBranch("claude/great-tesla-oqr31d")).toBe(false);
    expect(cloudKey("Bkourouma/Immotopia", "claude/x")).toBe("bkourouma/immotopia#claude/x");
  });
});

describe("contrat des corps JSON", () => {
  it("rapport de sessions : identifiant sûr, 200 événements par session, 40 sessions", () => {
    expect(sessionReportSchema.safeParse({ sessions: [] }).success).toBe(false);
    expect(sessionReportSchema.safeParse({ sessions: [{ sessionId: "../../etc/passwd", live: true }] }).success).toBe(false);
    expect(sessionReportSchema.safeParse({ sessions: [{ sessionId: "court", live: true }] }).success).toBe(false);
    expect(sessionReportSchema.safeParse({ sessions: [{ sessionId: SID, live: true, events: Array.from({ length: 201 }, () => ev("text", "x")) }] }).success).toBe(false);
    expect(sessionReportSchema.safeParse({ sessions: Array.from({ length: 41 }, () => ({ sessionId: SID, live: true })) }).success).toBe(false);
    expect(sessionReportSchema.safeParse({ sessions: [{ sessionId: SID, live: true, events: [ev("bidon", "x")] }] }).success).toBe(false);
    expect(sessionReportSchema.parse({ sessions: [{ sessionId: SID, live: false }] }).sessions[0].events).toEqual([]);
  });
  it("rapport de dépôts : claudeSessions facultatif, adresses contrôlées", () => {
    const repo = { fullName: REPO, claudeSessions: [{ branch: "claude/x", title: "t", prState: "OPEN", prUrl: "https://github.com/o/d/pull/1", sessionUrl: "https://claude.ai/code/session_1", updatedAt: "2026-10-03T10:00:00Z" }] };
    expect(repoIngestSchema.safeParse({ repos: [{ fullName: REPO }] }).success).toBe(true);
    expect(repoIngestSchema.safeParse({ repos: [repo] }).success).toBe(true);
    expect(repoIngestSchema.safeParse({ repos: [{ ...repo, claudeSessions: [{ ...repo.claudeSessions[0], prUrl: "javascript:alert(1)" }] }] }).success).toBe(false);
    expect(repoIngestSchema.safeParse({ repos: [{ ...repo, claudeSessions: [{ ...repo.claudeSessions[0], sessionUrl: "https://evil.example/x" }] }] }).success).toBe(false);
    expect(repoIngestSchema.safeParse({ repos: [{ ...repo, claudeSessions: [{ ...repo.claudeSessions[0], prState: "DRAFT" }] }] }).success).toBe(false);
  });
});

describe("rapport de l'agent du PC", () => {
  it("crée la session, numérote les événements, la rattache au projet par le dépôt", async () => {
    const cur = await sessions.recordSessionReport(
      report({ fromCursor: 0, cursor: 500 }, [ev("prompt", "Fais le menu", { at: at(5) }), ev("text", "D'accord, je commence.", { detail: "D'accord, je commence.", at: at(4) }), ev("tool_use", "Edit src/menu.ts", { tool: "Edit", toolUseId: "t1", at: at(3) })]),
      NOW,
    );
    expect(cur).toEqual({ [SID]: 500 });
    // L'état « Travaille » se calcule à l'heure de la lecture : on la fige sur NOW (sinon le test vieillit avec le calendrier).
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { session, events } = await sessions.getSession((await db.prisma.claudeSession.findFirstOrThrow()).id).finally(() => vi.useRealTimers());
    expect(events.map((e) => [e.seq, e.kind, e.title])).toEqual([
      [1, "prompt", "Fais le menu"],
      [2, "text", "D'accord, je commence."],
      [3, "tool_use", "Edit src/menu.ts"],
    ]);
    expect(events[0].at).toBe(at(5));
    expect(session).toMatchObject({ source: "LOCAL", projectId, projectName: "Immotopia", repo: REPO, title: "Données de test", branch: "main", host: "PC", model: "claude-sonnet-5-5", eventCount: 3, lastText: "D'accord, je commence.", localState: "WORKING", cloudState: null });
    expect(await sessions.sessionCursors()).toEqual({ [SID]: 500 });
  });

  it("suite : les nouveaux événements prolongent la numérotation, sans toucher au titre quand il est absent", async () => {
    await sessions.recordSessionReport(report({ title: undefined, fromCursor: 500, cursor: 900 }, [ev("tool_result", "Terminé", { toolUseId: "t1" }), ev("text", "Fini.", { detail: "Fini." })]), NOW);
    const s = await db.prisma.claudeSession.findFirstOrThrow({ include: { events: { orderBy: { seq: "asc" } } } });
    expect(s.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(s).toMatchObject({ title: "Données de test", cursor: 900, eventCount: 5, lastText: "Fini." });
  });

  it("envoi rejoué ou parti d'un mauvais octet : ignoré, aucun doublon, le serveur dit où il en est", async () => {
    const replay = await sessions.recordSessionReport(report({ fromCursor: 500, cursor: 900 }, [ev("text", "doublon")]), NOW);
    expect(replay).toEqual({ [SID]: 900 });
    const ahead = await sessions.recordSessionReport(report({ fromCursor: 5000, cursor: 6000 }, [ev("text", "trop loin")]), NOW);
    expect(ahead).toEqual({ [SID]: 900 });
    expect(await db.prisma.claudeSessionEvent.count()).toBe(5);
  });

  it("battement de cœur sans événement : met à jour l'état, rien d'autre ; la fermeture est prise en compte", async () => {
    await sessions.recordSessionReport(report({ live: false, lastActivityAt: at(1) }), NOW);
    const s = await db.prisma.claudeSession.findFirstOrThrow();
    expect(s).toMatchObject({ live: false, eventCount: 5, cursor: 900 });
    expect((await sessions.getSession(s.id)).session.localState).toBe("ENDED");
    // L'activité ne recule jamais (un rapport en retard ne rajeunit pas la session).
    await sessions.recordSessionReport(report({ lastActivityAt: at(60) }), NOW);
    expect((await db.prisma.claudeSession.findFirstOrThrow()).lastActivityAt?.toISOString()).toBe(at(0));
  });

  it("secrets masqués une seconde fois, date future ramenée à maintenant, transcript réécrit = on repart de zéro", async () => {
    await sessions.recordSessionReport(
      report({ reset: true, cursor: 200 }, [ev("prompt", "Mon token est ghp_abcdefghijklmnopqrstuvwxyz0123456789", { detail: "API_KEY=supersecretvalue1", at: "2999-01-01T00:00:00Z" })]),
      NOW,
    );
    const s = await db.prisma.claudeSession.findFirstOrThrow({ include: { events: true } });
    expect(s.events).toHaveLength(1);
    expect(s.events[0]).toMatchObject({ seq: 1, title: "Mon token est [masqué]", detail: "API_KEY=[masqué]" });
    expect(s.events[0].at.toISOString()).toBe(NOW.toISOString());
    expect(s).toMatchObject({ cursor: 200, eventCount: 1 });
  });

  it("session sans dépôt connu : rapprochée par le nom du dossier ; sinon sans projet, titre = dossier", async () => {
    const id2 = "22222222-2222-3333-4444-555555555555";
    await sessions.recordSessionReport(sessionReportSchema.parse({ sessions: [{ sessionId: id2, cwd: "D:\\APP\\UKAN", live: true, lastActivityAt: at(0) }] }), NOW);
    const ukan = await db.prisma.claudeSession.findUniqueOrThrow({ where: { source_externalId: { source: "LOCAL", externalId: id2 } } });
    expect(ukan).toMatchObject({ projectId, repo: "bkourouma/UKAN", title: "UKAN" });

    const id3 = "33333333-2222-3333-4444-555555555555";
    await sessions.recordSessionReport(sessionReportSchema.parse({ sessions: [{ sessionId: id3, cwd: "D:\\APP\\Inconnu", repo: "bkourouma/inconnu", live: true, lastActivityAt: at(0) }] }), NOW);
    const other = await db.prisma.claudeSession.findUniqueOrThrow({ where: { source_externalId: { source: "LOCAL", externalId: id3 } } });
    expect(other).toMatchObject({ projectId: null, repo: "bkourouma/inconnu", title: "Inconnu" });
  });

  it("le dépôt rapporté se rapproche sans tenir compte de la casse", async () => {
    expect(await sessions.resolveProject("BKOUROUMA/IMMOTOPIA")).toEqual({ projectId, repo: REPO });
    expect(await sessions.resolveProject(null, "D:\\APP\\ukan\\")).toEqual({ projectId, repo: "bkourouma/UKAN" });
    expect(await sessions.resolveProject(null, null)).toEqual({ projectId: null, repo: null });
  });
});

describe("sessions cloud (relevé GitHub)", () => {
  const item = (over: Record<string, unknown> = {}) => ({ branch: "claude/menu-ab12cd", title: "Ajoute le menu", prNumber: 7, prState: "OPEN" as const, prUrl: "https://github.com/bkourouma/immotopia/pull/7", sessionUrl: "https://claude.ai/code/session_01Abc", updatedAt: new Date(at(10)), ...over });

  it("une branche = une ligne, mise à jour à chaque relevé ; le lien de session ne s'efface pas", async () => {
    const repo = { fullName: REPO, projectId };
    await sessions.recordCloudSessions(repo, [item(), item({ branch: "claude/seule-xy", title: "claude/seule-xy", prNumber: null, prState: null, prUrl: null, sessionUrl: null, updatedAt: new Date(at(600)) })]);
    await sessions.recordCloudSessions(repo, [item({ prState: "MERGED", sessionUrl: null, updatedAt: new Date(at(2)) })]);
    const rows = await db.prisma.claudeSession.findMany({ where: { source: "CLOUD" }, orderBy: { externalId: "asc" } });
    expect(rows.map((r) => r.externalId)).toEqual([`${REPO}#claude/menu-ab12cd`, `${REPO}#claude/seule-xy`]);
    expect(rows[0]).toMatchObject({ prState: "MERGED", prNumber: 7, sessionUrl: "https://claude.ai/code/session_01Abc", projectId, repo: REPO });
    expect(rows[1]).toMatchObject({ prState: null, prNumber: null });
  });
});

describe("listes", () => {
  it("locales : ouvertes d'abord, puis par activité ; cloud à part ; fenêtres de temps ; filtre par projet", async () => {
    const old = "44444444-2222-3333-4444-555555555555";
    await sessions.recordSessionReport(sessionReportSchema.parse({ sessions: [{ sessionId: old, cwd: "D:\\APP\\Vieux", live: false, lastActivityAt: new Date(NOW.getTime() - 5 * 86_400_000).toISOString() }] }), NOW);
    await db.prisma.claudeSession.create({ data: { source: "CLOUD", externalId: "o/d#claude/ancienne", title: "Ancienne", prState: "MERGED", lastActivityAt: new Date(NOW.getTime() - 30 * 86_400_000) } });

    const all = await sessions.listSessions(undefined, NOW);
    expect(all.local.map((s) => s.title)).toEqual(["Données de test", "UKAN", "Inconnu"].filter((t) => all.local.some((s) => s.title === t)));
    expect(all.local.every((s) => s.source === "LOCAL")).toBe(true);
    expect(all.local.map((s) => s.title)).not.toContain("Vieux"); // fermée depuis 5 jours
    expect(all.cloud.map((s) => s.title)).toEqual(["Ajoute le menu", "claude/seule-xy"]); // la plus récente d'abord ; 30 jours = hors fenêtre
    expect(all.cloud[0]).toMatchObject({ cloudState: "MERGED", prNumber: 7, prUrl: expect.stringContaining("/pull/7"), localState: null });
    expect(all.agentLastSeenAt).toBe(NOW.toISOString());

    const mine = await sessions.listSessions(projectId, NOW);
    expect(mine.local.every((s) => s.projectId === projectId)).toBe(true);
    expect(mine.local.map((s) => s.title)).not.toContain("Inconnu");
    expect((await sessions.listSessions("projet-inexistant", NOW)).local).toEqual([]);
  });

  it("détail : ne rend que les événements après N ; session inconnue = 404", async () => {
    const s = await db.prisma.claudeSession.findFirstOrThrow({ where: { externalId: SID } });
    expect((await sessions.getSession(s.id, 0)).events).toHaveLength(1);
    expect((await sessions.getSession(s.id, 1)).events).toHaveLength(0);
    await expect(sessions.getSession("nope")).rejects.toMatchObject({ status: 404 });
  });
});
