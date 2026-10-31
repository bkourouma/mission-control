import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCreateSchema, runReportSchema } from "@/lib/schemas";

/**
 * Runs de Claude contre une VRAIE base SQLite temporaire (migrations réelles appliquées) :
 * prise atomique, un seul run par dépôt, numérotation des événements, arrêt, états finaux.
 */

let dir: string;
type Mod = typeof import("@/lib/claude-runs");
type Db = typeof import("@/lib/db");
let runs: Mod;
let db: Db;
let projectId: string;
let otherProjectId: string;

const REPO_A = "bkourouma/abracodabra";
const REPO_B = "bkourouma/immotopia";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-runs-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  runs = await import("@/lib/claude-runs");
  const p = await db.prisma.project.create({ data: { name: "Abracodabra", repos: { create: [{ fullName: REPO_A }, { fullName: REPO_B }] } } });
  projectId = p.id;
  otherProjectId = (await db.prisma.project.create({ data: { name: "Autre", repos: { create: [{ fullName: "bkourouma/autre" }] } } })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const assistantText = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });

describe("contrat des corps JSON", () => {
  it("création : il faut un numéro d'issue OU un titre", () => {
    expect(runCreateSchema.safeParse({ repo: REPO_A }).success).toBe(false);
    expect(runCreateSchema.safeParse({ repo: REPO_A, issueNumber: 12 }).success).toBe(true);
    expect(runCreateSchema.safeParse({ repo: REPO_A, title: "Corriger le login" }).success).toBe(true);
    expect(runCreateSchema.safeParse({ repo: "pas un dépôt", title: "x" }).success).toBe(false);
    expect(runCreateSchema.safeParse({ repo: REPO_A, issueNumber: 0 }).success).toBe(false);
  });
  it("rapport : vide accepté (battement de cœur), adresses http(s) seulement, 200 événements max", () => {
    expect(runReportSchema.parse({})).toEqual({ events: [] });
    expect(runReportSchema.safeParse({ prUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(runReportSchema.safeParse({ prUrl: "https://github.com/o/r/pull/1" }).success).toBe(true);
    expect(runReportSchema.safeParse({ events: Array.from({ length: 201 }, () => ({})) }).success).toBe(false);
    expect(runReportSchema.safeParse({ status: "QUEUED" }).success).toBe(false);
  });
});

describe("création", () => {
  it("dépose un run en attente, avec un titre par défaut pour une issue existante", async () => {
    const run = await runs.createRun(projectId, { repo: "BKourouma/Abracodabra", issueNumber: 7 });
    expect(run).toMatchObject({ status: "QUEUED", repo: REPO_A, issueNumber: 7, title: "Issue n°7", eventCount: 0, projectName: "Abracodabra" });
    await runs.requestStop(run.id); // nettoyage : ne pas polluer la file des tests suivants
  });
  it("refuse un dépôt qui n'est pas relié au projet, et un projet inconnu", async () => {
    await expect(runs.createRun(otherProjectId, { repo: REPO_A, title: "x" })).rejects.toMatchObject({ status: 400 });
    await expect(runs.createRun("inconnu", { repo: REPO_A, title: "x" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("prise par le relais", () => {
  it("rend les demandes dans l'ordre, une seule à la fois par dépôt", async () => {
    const a1 = await runs.createRun(projectId, { repo: REPO_A, title: "A1" });
    await new Promise((r) => setTimeout(r, 5));
    const a2 = await runs.createRun(projectId, { repo: REPO_A, title: "A2" });
    const b1 = await runs.createRun(projectId, { repo: REPO_B, title: "B1" });

    const first = await runs.claimNextRun();
    expect(first).toMatchObject({ id: a1.id, repo: REPO_A, title: "A1" });
    // A2 attend (A1 tourne sur le même dépôt) : on passe à B1.
    const second = await runs.claimNextRun();
    expect(second?.id).toBe(b1.id);
    expect(await runs.claimNextRun()).toBeNull();

    // A1 terminé → A2 devient disponible.
    await runs.recordReport(a1.id, { events: [], status: "SUCCESS" });
    expect((await runs.claimNextRun())?.id).toBe(a2.id);
    for (const id of [a2.id, b1.id]) await runs.recordReport(id, { events: [], status: "SUCCESS" });
  });

  it("deux prises simultanées ne reçoivent jamais le même run", async () => {
    const x = await runs.createRun(projectId, { repo: REPO_A, title: "X" });
    const y = await runs.createRun(projectId, { repo: REPO_B, title: "Y" });
    const [c1, c2] = await Promise.all([runs.claimNextRun(), runs.claimNextRun()]);
    const ids = [c1?.id, c2?.id].filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of [x.id, y.id]) await runs.requestStop(id);
    for (const id of ids) await runs.recordReport(id as string, { events: [], status: "SUCCESS" });
  });

  it("refuse de servir un type de run inconnu du relais (PR_REVIEW reste en file, jamais servi comme run d'écriture)", async () => {
    const review = await db.prisma.claudeRun.create({
      data: { kind: "PR_REVIEW", repo: REPO_B, title: "Vérification", projectId, prNumber: 7, branch: "claude/issue-7" },
    });
    expect(await runs.claimNextRun()).toBeNull();
    expect((await db.prisma.claudeRun.findUnique({ where: { id: review.id } }))?.status).toBe("QUEUED");
    await db.prisma.claudeRun.delete({ where: { id: review.id } });
  });

  it("rend le dépôt par défaut quand OpenClaw l'a relevé", async () => {
    await db.prisma.projectRepo.update({ where: { fullName: REPO_A }, data: { defaultBranch: "main" } });
    const run = await runs.createRun(projectId, { repo: REPO_A, title: "branche" });
    expect(await runs.claimNextRun()).toMatchObject({ kind: "ISSUE", defaultBranch: "main" });
    await runs.recordReport(run.id, { events: [], status: "SUCCESS" });
  });
});

describe("rapport d'événements", () => {
  it("numérote sans trou d'un envoi à l'autre, masque les secrets, enregistre coût et PR", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Suivi" });
    await runs.claimNextRun();

    const r1 = await runs.recordReport(created.id, {
      events: [
        { type: "system", subtype: "init", model: "claude-sonnet-5-5" },
        assistantText("Je lis le fichier."),
        { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/w/abracodabra/.env" } }] } },
        { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "DASHBOARD_PASSWORD=motDePasseTresSecret" }] } },
        { type: "inconnu" }, // ignoré
      ],
      issueNumber: 12,
      issueUrl: "https://github.com/bkourouma/abracodabra/issues/12",
      branch: "claude/issue-12",
    });
    expect(r1).toEqual({ status: "RUNNING", stop: false });

    await runs.recordReport(created.id, { events: [assistantText("Terminé."), { type: "result", subtype: "success", is_error: false, result: "Correctif prêt.", total_cost_usd: 0.31, num_turns: 4 }] });
    const done = await runs.recordReport(created.id, { events: [{ type: "log", message: "PR ouverte" }], status: "SUCCESS", prUrl: "https://github.com/bkourouma/abracodabra/pull/13" });
    expect(done.status).toBe("SUCCESS");

    const { run, events } = await runs.getRun(created.id);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(events.map((e) => e.kind)).toEqual(["init", "text", "tool_use", "tool_result", "text", "result", "log"]);
    expect(events[2]).toMatchObject({ tool: "Read", title: "Read .env", toolUseId: "t1" });
    expect(JSON.stringify(events)).not.toContain("motDePasseTresSecret");
    expect(run).toMatchObject({
      status: "SUCCESS",
      eventCount: 7,
      issueNumber: 12,
      branch: "claude/issue-12",
      prUrl: "https://github.com/bkourouma/abracodabra/pull/13",
      costUsd: 0.31,
      turns: 4,
      model: "claude-sonnet-5-5",
      summary: "Correctif prêt.",
    });
    expect(run.finishedAt).not.toBeNull();
    expect(run.startedAt).not.toBeNull();
  });

  it("`after` ne rend que les événements suivants (suivi en direct)", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Direct" });
    await runs.claimNextRun();
    await runs.recordReport(created.id, { events: [assistantText("un"), assistantText("deux"), assistantText("trois")] });
    expect((await runs.getRun(created.id, 2)).events.map((e) => e.title)).toEqual(["trois"]);
    expect((await runs.getRun(created.id, 3)).events).toEqual([]);
    await runs.recordReport(created.id, { events: [], status: "SUCCESS" });
  });

  it("un événement `result` en échec, sans statut explicite, marque le run en échec", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Echec" });
    await runs.claimNextRun();
    const r = await runs.recordReport(created.id, { events: [{ type: "result", subtype: "error_max_turns", is_error: true }] });
    expect(r.status).toBe("FAILED");
    expect((await runs.getRun(created.id)).run.finishedAt).not.toBeNull();
  });

  it("un run terminé ne change plus (rapport tardif ignoré), run inconnu → 404", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Final" });
    await runs.claimNextRun();
    await runs.recordReport(created.id, { events: [], status: "FAILED", error: "TOKEN=abcdef123456 refusé" });
    const late = await runs.recordReport(created.id, { events: [], status: "SUCCESS", prUrl: "https://github.com/o/r/pull/9" });
    expect(late.status).toBe("FAILED");
    const { run } = await runs.getRun(created.id);
    expect(run.prUrl).toBeNull();
    expect(run.error).toBe("TOKEN=[masqué] refusé");
    await expect(runs.recordReport("inconnu", { events: [] })).rejects.toMatchObject({ status: 404 });
  });
});

describe("arrêt", () => {
  it("run en attente : arrêté tout de suite", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Attente" });
    const stopped = await runs.requestStop(created.id);
    expect(stopped.status).toBe("STOPPED");
    expect(stopped.finishedAt).not.toBeNull();
    expect(await runs.claimNextRun()).toBeNull(); // il ne sera jamais pris
  });

  it("run vivant : demande transmise au relais, qui répond stop:true puis rapporte STOPPED", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Vivant" });
    await runs.claimNextRun();
    const req = await runs.requestStop(created.id);
    expect(req).toMatchObject({ status: "RUNNING", stopRequested: true });

    const beat = await runs.recordReport(created.id, { events: [] });
    expect(beat).toEqual({ status: "RUNNING", stop: true });

    // Claude tué : le relais rapporte un échec ; vu l'arrêt demandé, c'est « arrêté ».
    const end = await runs.recordReport(created.id, { events: [{ type: "log", message: "Claude arrêté" }], status: "FAILED" });
    expect(end.status).toBe("STOPPED");
    expect(end.stop).toBe(true); // un run STOPPED répond toujours stop
  });

  it("run abandonné (relais silencieux > 3 min) : arrêt immédiat ; run terminé → 409", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Abandonné" });
    await runs.claimNextRun();
    await db.prisma.$executeRawUnsafe(`UPDATE ClaudeRun SET updatedAt = ? WHERE id = ?`, Date.now() - 10 * 60_000, created.id);
    expect((await runs.requestStop(created.id)).status).toBe("STOPPED");
    await expect(runs.requestStop(created.id)).rejects.toMatchObject({ status: 409 });
    await expect(runs.requestStop("inconnu")).rejects.toMatchObject({ status: 404 });
  });
});

describe("liste", () => {
  it("rend les runs du projet, les plus récents d'abord, jamais ceux d'un autre projet", async () => {
    const list = await runs.listRuns(projectId);
    expect(list.length).toBeGreaterThan(5);
    expect(list.every((r) => r.projectId === projectId)).toBe(true);
    const times = list.map((r) => r.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(await runs.listRuns(otherProjectId)).toEqual([]);
  });
});
