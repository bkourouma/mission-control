import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GithubIndisponible } from "@/lib/seo/superviseur/github";

/** Runs SUPERVISEUR et PR_FIX contre une VRAIE base SQLite temporaire (migrations réelles). Aucun appel réseau : la vérification GitHub est injectée. */

let dir: string;
type Mod = typeof import("@/lib/claude-runs");
type Db = typeof import("@/lib/db");
let runs: Mod;
let db: Db;
let projectId: string;

const REPO_A = "bkourouma/site-a";
const REPO_B = "bkourouma/site-b";
const URL_A = (n: number) => `https://github.com/${REPO_A}/pull/${n}`;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-runs-sup-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  // Ces tests ne portent pas sur l'authentification : l'abonnement est déclaré prêt pour qu'ils restent valables après la date de bascule.
  process.env.MC_CLAUDE_SUBSCRIPTION_READY = "1";
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  runs = await import("@/lib/claude-runs");
  const p = await db.prisma.project.create({
    data: { name: "Sites", repos: { create: [{ fullName: REPO_A, defaultBranch: "main" }, { fullName: REPO_B, defaultBranch: "main" }] } },
  });
  projectId = p.id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.claudeRun.deleteMany({});
});

const fixInput = (over: Partial<Parameters<Mod["createPrFixRun"]>[0]> = {}) => ({
  projectId,
  repo: REPO_A,
  prNumber: 8,
  prUrl: URL_A(8),
  branch: "claude/issue-7",
  attempt: 1,
  maxAttempts: 2,
  failures: [{ name: "build", url: "https://github.com/x/y/actions/runs/1" }],
  ...over,
});
const ok = async () => null;
/** Horloge fixée avant la date de bascule (2026-11-16) : le mode `auth` attendu est « API », quelle que soit la date réelle d'exécution. */
const NOW = new Date("2026-11-05T12:00:00.000Z");

/** Insère directement un run PR_FIX (sans passer par les contrôles de createPrFixRun). */
const rawFix = (data: Record<string, unknown> = {}) =>
  db.prisma.claudeRun.create({
    data: { kind: "PR_FIX", projectId, repo: REPO_A, title: "fix", branch: "claude/issue-7", prNumber: 8, prUrl: URL_A(8), ...data } as never,
  });

describe("SUPERVISEUR", () => {
  it("createRun accepte kind SUPERVISEUR, et claimNextRun renvoie la forme d'une issue", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Mission", body: "Descriptif" }, { kind: "SUPERVISEUR" });
    expect(created).toMatchObject({ kind: "SUPERVISEUR", status: "QUEUED", repo: REPO_A });
    expect(await runs.claimNextRun({ now: NOW })).toEqual({ id: created.id, kind: "SUPERVISEUR", repo: REPO_A, title: "Mission", body: "Descriptif", issueNumber: null, defaultBranch: "main", auth: "API" });
  });
  it("par défaut, createRun reste une ISSUE", async () => {
    expect((await runs.createRun(projectId, { repo: REPO_A, issueNumber: 3 })).kind).toBe("ISSUE");
  });
  it("recordReport traite SUPERVISEUR comme ISSUE (liens, coût, fin)", async () => {
    const created = await runs.createRun(projectId, { repo: REPO_A, title: "Mission" }, { kind: "SUPERVISEUR" });
    await runs.claimNextRun();
    await runs.recordReport(created.id, { events: [{ type: "result", subtype: "success", is_error: false, result: "Fait.", total_cost_usd: 0.5, num_turns: 2 }], issueNumber: 21, issueUrl: "https://github.com/o/r/issues/21", branch: "claude/x" });
    const end = await runs.recordReport(created.id, { events: [], status: "SUCCESS", prUrl: "https://github.com/o/r/pull/22" });
    expect(end.status).toBe("SUCCESS");
    expect((await runs.getRun(created.id)).run).toMatchObject({ issueNumber: 21, branch: "claude/x", prUrl: "https://github.com/o/r/pull/22", costUsd: 0.5, summary: "Fait." });
  });
});

describe("PR_FIX : prise par le relais", () => {
  it("renvoie la forme attendue, avec valeurs par défaut et liste d'échecs illisible → vide", async () => {
    const full = await rawFix({ fixAttempt: 2, fixMaxAttempts: 3, fixFailures: JSON.stringify([{ name: "lint", url: null, logTail: "boom" }, { name: "build", url: "https://x/y" }, { pasDeNom: 1 }]) });
    expect(await runs.claimNextRun({ now: NOW })).toEqual({
      id: full.id,
      kind: "PR_FIX",
      repo: REPO_A,
      title: "fix",
      branch: "claude/issue-7",
      prNumber: 8,
      prUrl: URL_A(8),
      defaultBranch: "main",
      attempt: 2,
      maxAttempts: 3,
      failures: [{ name: "lint", url: null, logTail: "boom" }, { name: "build", url: "https://x/y" }],
      auth: "API",
    });
    await runs.recordReport(full.id, { events: [], status: "SUCCESS" });

    const bare = await rawFix({ repo: REPO_B, fixFailures: "pas du json" });
    expect(await runs.claimNextRun()).toMatchObject({ id: bare.id, attempt: 1, maxAttempts: 2, failures: [] });
  });

  it("passe avant un ISSUE plus ancien, même noyé derrière plus de 20 demandes", async () => {
    for (let i = 0; i < 22; i++) await db.prisma.claudeRun.create({ data: { kind: "ISSUE", projectId, repo: REPO_B, title: `i${i}`, createdAt: new Date(Date.now() - 100_000 + i) } });
    const fix = await rawFix({ createdAt: new Date() });
    expect((await runs.claimNextRun())?.id).toBe(fix.id);
  });

  it("branche invalide : FAILED en français, et la demande suivante est servie", async () => {
    const cases = ["", "feature/x", "main"];
    const bad = [];
    for (const b of cases) bad.push(await rawFix({ branch: b || null, prNumber: 50 + bad.length }));
    const issue = await runs.createRun(projectId, { repo: REPO_A, title: "Suite" });
    const claimed = await runs.claimNextRun();
    expect(claimed?.id).toBe(issue.id);
    for (const b of bad) {
      const { run } = await runs.getRun(b.id);
      expect(run.status).toBe("FAILED");
      expect(run.error).toMatch(/Branche refusée/);
      expect(run.finishedAt).not.toBeNull();
    }
  });

  it("sans numéro de PR, jamais renvoyé", async () => {
    await rawFix({ prNumber: null });
    expect(await runs.claimNextRun()).toBeNull();
  });
});

describe("un seul RUNNING par dépôt", () => {
  it("tous types confondus, sans bloquer un autre dépôt", async () => {
    const sup = await runs.createRun(projectId, { repo: REPO_A, title: "S" }, { kind: "SUPERVISEUR" });
    const fix = await rawFix();
    const issueB = await runs.createRun(projectId, { repo: REPO_B, title: "B" });
    // le PR_FIX passe d'abord ; le SUPERVISEUR du même dépôt attend ; le dépôt B est servi.
    expect((await runs.claimNextRun())?.id).toBe(fix.id);
    expect((await runs.claimNextRun())?.id).toBe(issueB.id);
    expect(await runs.claimNextRun()).toBeNull();
    await runs.recordReport(fix.id, { events: [], status: "SUCCESS" });
    expect((await runs.claimNextRun())?.id).toBe(sup.id);
  });

  it("garde de course : un run plus ancien déjà RUNNING (apparu après la lecture) → ce run reste en attente", async () => {
    const queued = await runs.createRun(projectId, { repo: REPO_A, title: "Course" });
    // Un « autre relais » a pris un run du même dépôt entre la lecture des occupés et la prise.
    const model = db.prisma.claudeRun;
    const original = model.updateMany.bind(model);
    const spy = vi.spyOn(model, "updateMany");
    const older = await db.prisma.claudeRun.create({ data: { kind: "ISSUE", projectId, repo: REPO_A, title: "Déjà là", status: "QUEUED" } });
    spy.mockImplementationOnce(((args: Parameters<typeof original>[0]) => {
      // juste avant la prise du run en attente, l'autre run devient RUNNING, plus ancien.
      return db.prisma.claudeRun.update({ where: { id: older.id }, data: { status: "RUNNING", startedAt: new Date(Date.now() - 60_000) } }).then(() => {
        spy.mockRestore();
        return original(args);
      });
    }) as never);
    const claimed = await runs.claimNextRun();
    spy.mockRestore();
    // Le plus ancien en attente (queued) a été tenté ; il est rendu, donc rien n'est renvoyé pour ce dépôt.
    expect(claimed).toBeNull();
    const after = await runs.getRun(queued.id);
    expect(after.run.status).toBe("QUEUED");
    expect(after.run.startedAt).toBeNull();
    expect((await runs.getRun(older.id)).run.status).toBe("RUNNING");
  });
});

describe("createPrFixRun", () => {
  it("cas nominal : crée un PR_FIX en attente, avec journaux limités et secrets masqués", async () => {
    const check = vi.fn(ok);
    const { id } = await runs.createPrFixRun(
      fixInput({
        repo: "BKourouma/Site-A",
        failures: [
          { name: "x".repeat(300), url: null, logTail: "TOKEN=abcdef123456 " + "z".repeat(9000) },
          ...Array.from({ length: 30 }, (_, i) => ({ name: `c${i}`, url: null })),
        ],
      }),
      { check },
    );
    expect(check).toHaveBeenCalledWith(REPO_A, 8, "claude/issue-7");
    const row = await db.prisma.claudeRun.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ kind: "PR_FIX", status: "QUEUED", repo: REPO_A, branch: "claude/issue-7", prNumber: 8, prUrl: URL_A(8), fixAttempt: 1, fixMaxAttempts: 2, title: "Corriger la CI de la PR n°8", body: null });
    const failures = JSON.parse(row.fixFailures ?? "[]");
    expect(failures).toHaveLength(20);
    expect(failures[0].name).toHaveLength(200);
    expect(failures[0].logTail.length).toBeLessThanOrEqual(8000);
    expect(failures[0].logTail).not.toContain("abcdef123456");
  });

  it("refuse : projet inconnu, dépôt non relié, branche hors claude/, branche par défaut", async () => {
    const check = vi.fn(ok);
    await expect(runs.createPrFixRun(fixInput({ projectId: "inconnu" }), { check })).rejects.toMatchObject({ status: 404 });
    await expect(runs.createPrFixRun(fixInput({ repo: "autre/depot" }), { check })).rejects.toMatchObject({ status: 400 });
    await expect(runs.createPrFixRun(fixInput({ branch: "feature/x" }), { check })).rejects.toMatchObject({ status: 400 });
    await db.prisma.projectRepo.update({ where: { fullName: REPO_A }, data: { defaultBranch: "claude/defaut" } });
    await expect(runs.createPrFixRun(fixInput({ branch: "claude/defaut" }), { check })).rejects.toMatchObject({ status: 400 });
    await db.prisma.projectRepo.update({ where: { fullName: REPO_A }, data: { defaultBranch: "main" } });
    expect(check).not.toHaveBeenCalled();
    expect(await db.prisma.claudeRun.count()).toBe(0);
  });

  it("doublon actif → 409 ; plafond de tentatives → 409", async () => {
    const check = vi.fn(ok);
    const first = await runs.createPrFixRun(fixInput(), { check });
    await expect(runs.createPrFixRun(fixInput({ attempt: 2 }), { check })).rejects.toMatchObject({ status: 409 });
    await db.prisma.claudeRun.update({ where: { id: first.id }, data: { status: "FAILED" } });
    await runs.createPrFixRun(fixInput({ attempt: 2 }), { check }); // 2e tentative
    await db.prisma.claudeRun.updateMany({ where: { kind: "PR_FIX" }, data: { status: "FAILED" } });
    await expect(runs.createPrFixRun(fixInput({ attempt: 3 }), { check })).rejects.toMatchObject({ status: 409 });
    // une autre PR n'est pas concernée
    await runs.createPrFixRun(fixInput({ prNumber: 9, prUrl: URL_A(9) }), { check });
  });

  it("GitHub donne une raison → 422, aucun run créé", async () => {
    await expect(runs.createPrFixRun(fixInput(), { check: async () => "La pull request n°8 n'est plus ouverte." })).rejects.toMatchObject({ status: 422, message: "La pull request n°8 n'est plus ouverte." });
    expect(await db.prisma.claudeRun.count()).toBe(0);
  });

  it("GitHub indisponible → 503 en français, aucun run créé", async () => {
    const err = await runs
      .createPrFixRun(fixInput(), {
        check: async () => {
          throw new GithubIndisponible("Aucun jeton GitHub (GITHUB_TOKEN) n'est configuré côté serveur.");
        },
      })
      .catch((e) => e);
    expect(err).toMatchObject({ status: 503 });
    expect(err.message).toMatch(/^Impossible de vérifier la pull request auprès de GitHub : /);
    expect(await db.prisma.claudeRun.count()).toBe(0);
  });
});

describe("countPrFixRuns", () => {
  it("compte les corrections d'une PR, dépôt insensible à la casse", async () => {
    expect(await runs.countPrFixRuns(REPO_A, 8)).toEqual({ total: 0, active: 0 });
    await rawFix({ status: "FAILED" });
    await rawFix({ status: "QUEUED" });
    await rawFix({ prNumber: 9 });
    await rawFix({ repo: REPO_B });
    expect(await runs.countPrFixRuns("BKourouma/SITE-A", 8)).toEqual({ total: 2, active: 1 });
  });
});

describe("recordReport sur PR_FIX", () => {
  it("réussi sans PR ni issue : SUCCESS, branche et coût gardés, prUrl du run jamais remplacé", async () => {
    const { id } = await runs.createPrFixRun(fixInput(), { check: ok });
    await runs.claimNextRun();
    await runs.recordReport(id, { events: [{ type: "result", subtype: "success", is_error: false, result: "CI corrigée.", total_cost_usd: 0.2, num_turns: 3 }], branch: "claude/issue-7", prUrl: "https://github.com/autre/pull/1" });
    const end = await runs.recordReport(id, { events: [], status: "SUCCESS" });
    expect(end).toEqual({ status: "SUCCESS", stop: false });
    const { run } = await runs.getRun(id);
    expect(run).toMatchObject({ status: "SUCCESS", branch: "claude/issue-7", prUrl: URL_A(8), issueNumber: null, costUsd: 0.2, summary: "CI corrigée.", error: null });
    expect(run.finishedAt).not.toBeNull();
    expect((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id } })).prNumber).toBe(8);
  });
});
