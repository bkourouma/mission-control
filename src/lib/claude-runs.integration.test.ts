import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  // Les tests historiques de ce fichier ne portent pas sur l'authentification : l'abonnement y est déclaré prêt pour qu'ils restent
  // valables après la date de bascule (les tests d'authentification injectent leur propre environnement).
  process.env.MC_CLAUDE_SUBSCRIPTION_READY = "1";
  process.env.MC_SERVE_PR_REVIEW = "1"; // les vérifications ne sont servies qu'avec cet interrupteur (voir isPrReviewServed)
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

  it("sert un PR_REVIEW valide avec sa consigne (la preuve complète est dans la section authentification)", async () => {
    const review = await db.prisma.claudeRun.create({
      data: { kind: "PR_REVIEW", repo: REPO_B, title: "Vérification", projectId, prNumber: 7, branch: "claude/issue-7", body: JSON.stringify({ prompt: "Vérifie.", headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }) },
    });
    expect(await runs.claimNextRun()).toMatchObject({ id: review.id, kind: "PR_REVIEW", headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", prompt: "Vérifie." });
    await runs.recordReport(review.id, { events: [], status: "SUCCESS" });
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

// ── Authentification à la prise ──────────────────────────────

describe("authentification à la prise", () => {
  const BEFORE = new Date("2026-11-05T12:00:00.000Z");
  const AFTER = new Date("2026-11-20T12:00:00.000Z"); // après le 2026-11-16 00:00 UTC
  const READY = { MC_CLAUDE_SUBSCRIPTION_READY: "1", MC_SERVE_PR_REVIEW: "1" };
  const NOT_READY = {};

  beforeEach(async () => {
    await db.prisma.autopilotEvent.deleteMany();
    await db.prisma.seoRecommendation.deleteMany();
    await db.prisma.claudeRun.deleteMany();
    await db.prisma.autopilotPolicy.deleteMany();
    await db.prisma.site.deleteMany();
  });

  const stored = (id: string) => db.prisma.claudeRun.findUniqueOrThrow({ where: { id } });
  const review = (data: Record<string, unknown> = {}) =>
    db.prisma.claudeRun.create({
      data: { kind: "PR_REVIEW", repo: REPO_B, title: "Vérification", projectId, prNumber: 7, branch: "claude/issue-7", prUrl: "https://github.com/bkourouma/immotopia/pull/7", body: JSON.stringify({ prompt: "Vérifie la PR.", headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }), ...data } as never,
    });
  const issue = (title: string, repo = REPO_A, data: Record<string, unknown> = {}) => db.prisma.claudeRun.create({ data: { kind: "ISSUE", repo, title, projectId, ...data } as never });
  const spend = (costUsd: number, authMode: string | null, startedAt: Date) =>
    db.prisma.claudeRun.create({ data: { kind: "ISSUE", repo: "bkourouma/autre", title: "dépense", status: "SUCCESS", costUsd, authMode, startedAt, finishedAt: startedAt } as never });
  const events = (where: Record<string, unknown>) => db.prisma.autopilotEvent.findMany({ where: where as never });

  it("file vide : aucune écriture (ni politique ni journal)", async () => {
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
    expect(await db.prisma.autopilotPolicy.count()).toBe(0);
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });

  it("les cinq types servis portent `auth` et écrivent `authMode` sur le run", async () => {
    const cases: { id: string; kind: string }[] = [];
    const next = async (kind: string) => {
      const c = await runs.claimNextRun({ now: BEFORE, env: READY });
      expect(c).toMatchObject({ kind, auth: "API" });
      const row = await stored((c as { id: string }).id);
      expect(row).toMatchObject({ status: "RUNNING", authMode: "API" });
      cases.push({ id: row.id, kind });
      await runs.recordReport(row.id, { events: [], status: "SUCCESS" });
    };
    await runs.createRun(projectId, { repo: REPO_A, title: "I" });
    await next("ISSUE");
    await runs.createRun(projectId, { repo: REPO_A, title: "S" }, { kind: "SUPERVISEUR" });
    await next("SUPERVISEUR");
    await db.prisma.claudeRun.create({
      data: {
        kind: "SEO_AUDIT",
        siteId: "umami-x",
        siteDomain: "exemple.com",
        title: "Analyse",
        dossier: JSON.stringify({ site: { name: "Exemple", domain: "exemple.com", property: "sc-domain:exemple.com" }, period: { start: "2026-10-01", end: "2026-10-28" }, previousPeriod: { start: "2026-09-03", end: "2026-09-30" }, pages: [], searchConsole: { available: false, reason: "test" } }),
      },
    });
    await next("SEO_AUDIT");
    await db.prisma.claudeRun.create({ data: { kind: "PR_FIX", repo: REPO_A, projectId, title: "fix", branch: "claude/issue-7", prNumber: 8, prUrl: "https://github.com/bkourouma/abracodabra/pull/8" } });
    await next("PR_FIX");
    await review();
    await next("PR_REVIEW");
    expect(cases).toHaveLength(5);
  });

  it("la forme servie d'un PR_REVIEW : dépôt, PR, branche, branche par défaut, commit, consigne", async () => {
    await db.prisma.projectRepo.update({ where: { fullName: REPO_B }, data: { defaultBranch: "main" } });
    const r = await review();
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toEqual({
      id: r.id,
      kind: "PR_REVIEW",
      repo: REPO_B,
      title: "Vérification",
      prNumber: 7,
      prUrl: "https://github.com/bkourouma/immotopia/pull/7",
      branch: "claude/issue-7",
      defaultBranch: "main",
      headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      prompt: "Vérifie la PR.",
      auth: "API",
    });
  });

  it("un PR_REVIEW sans branche est servi (branch nul)", async () => {
    await review({ branch: null });
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toMatchObject({ kind: "PR_REVIEW", branch: null });
  });

  it("un PR_REVIEW passe avant une issue plus ancienne, mais après une correction de CI", async () => {
    await issue("ancienne", REPO_A);
    await new Promise((r) => setTimeout(r, 5));
    const r = await review();
    await new Promise((r2) => setTimeout(r2, 5));
    const fix = await db.prisma.claudeRun.create({ data: { kind: "PR_FIX", repo: "bkourouma/autre", projectId: otherProjectId, title: "fix", branch: "claude/x", prNumber: 3 } });
    expect((await runs.claimNextRun({ now: BEFORE, env: READY }))?.id).toBe(fix.id);
    expect((await runs.claimNextRun({ now: BEFORE, env: READY }))?.id).toBe(r.id);
  });

  it("un PR_REVIEW n'est pas servi si un run tourne déjà sur son dépôt", async () => {
    await db.prisma.claudeRun.create({ data: { kind: "ISSUE", repo: REPO_B, projectId, title: "en cours", status: "RUNNING", startedAt: new Date() } });
    const r = await review();
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
    expect((await stored(r.id)).status).toBe("QUEUED");
  });

  it("PR_REVIEW à la consigne illisible ou incomplète : FAILED, jamais servi", async () => {
    const bad: Record<string, unknown>[] = [
      { body: null },
      { body: "pas du json" },
      { body: JSON.stringify({ headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }) },
      { body: JSON.stringify({ prompt: "  ", headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }) },
      { body: JSON.stringify({ prompt: "ok", headSha: "abc12" }) }, // trop court
      { body: JSON.stringify({ prompt: "ok", headSha: "abc1234" }) }, // abrégé : 40 ou 64 caractères exigés
      { body: JSON.stringify({ prompt: "ok", headSha: "A".repeat(40) }) }, // majuscules refusées
      { body: JSON.stringify({ prompt: "ok", headSha: "zzzzzzzz" }) }, // pas hexadécimal
      { body: JSON.stringify({ prompt: "ok", headSha: "a".repeat(65) }) }, // trop long
      { body: JSON.stringify({ prompt: 3, headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }) },
      { prNumber: null },
      { prNumber: 0 },
      { repo: " " },
    ];
    for (const over of bad) {
      const r = await review(over);
      expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
      expect(await stored(r.id)).toMatchObject({ status: "FAILED", error: "Consigne de vérification illisible ou incomplète." });
      expect((await stored(r.id)).finishedAt).not.toBeNull();
    }
  });

  it("un PR_REVIEW de 64 caractères hexadécimaux est servi", async () => {
    await review({ body: JSON.stringify({ prompt: "ok", headSha: "b".repeat(64) }) });
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toMatchObject({ kind: "PR_REVIEW", headSha: "b".repeat(64) });
  });

  it("sans MC_SERVE_PR_REVIEW, un PR_REVIEW reste en file (et ne bloque pas les autres runs)", async () => {
    const r = await review();
    const i = await issue("normale", REPO_A);
    const sansInterrupteur = { MC_CLAUDE_SUBSCRIPTION_READY: "1" };
    expect((await runs.claimNextRun({ now: BEFORE, env: sansInterrupteur }))?.id).toBe(i.id);
    expect(await runs.claimNextRun({ now: BEFORE, env: sansInterrupteur })).toBeNull();
    expect((await stored(r.id)).status).toBe("QUEUED");
    expect(runs.isPrReviewServed({})).toBe(false);
    expect(runs.isPrReviewServed({ MC_SERVE_PR_REVIEW: "  OUI " })).toBe(true);
    expect(runs.isPrReviewServed({ MC_SERVE_PR_REVIEW: "0" })).toBe(false);
  });

  it("recordReport d'un PR_REVIEW : range le dernier message dans report (borné), sans le valider comme rapport SEO ni toucher branche et PR", async () => {
    const r = await review();
    await runs.claimNextRun({ now: BEFORE, env: READY });
    const verdict = '{"verdict":"OK","reasons":[]}';
    const res = await runs.recordReport(r.id, { events: [], status: "SUCCESS", report: verdict, prUrl: "https://github.com/x/y/pull/99", branch: "autre" });
    expect(res.status).toBe("SUCCESS");
    expect(await stored(r.id)).toMatchObject({ status: "SUCCESS", report: verdict, branch: "claude/issue-7", prUrl: "https://github.com/bkourouma/immotopia/pull/7" });
    expect((await stored(r.id)).finishedAt).not.toBeNull();

    const long = await review({ prNumber: 8 });
    await runs.claimNextRun({ now: BEFORE, env: READY });
    await runs.recordReport(long.id, { events: [], status: "FAILED", report: "x".repeat(runs.REVIEW_REPORT_MAX_CHARS + 500) });
    const row = await stored(long.id);
    expect(row.status).toBe("FAILED");
    expect(row.report).toHaveLength(runs.REVIEW_REPORT_MAX_CHARS);
  });

  it("un type inconnu reste refusé : jamais servi, toujours en file", async () => {
    expect(runs.CLAIMABLE_KINDS).toEqual(["ISSUE", "SEO_AUDIT", "SUPERVISEUR", "PR_FIX", "PR_REVIEW"]);
    expect(runs.CLAIMABLE_KINDS).not.toContain("INCONNU");
    const now = Date.now();
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO ClaudeRun (id, kind, repo, title, status, stopRequested, auto, eventCount, createdAt, updatedAt) VALUES ('run-inconnu', 'INCONNU', ?, 'Type futur', 'QUEUED', 0, 0, 0, ?, ?)`,
      REPO_A,
      now,
      now,
    );
    try {
      expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
      const rows = await db.prisma.$queryRawUnsafe<{ status: string; authMode: string | null }[]>(`SELECT status, authMode FROM ClaudeRun WHERE id = 'run-inconnu'`);
      expect(rows[0]).toEqual({ status: "QUEUED", authMode: null });
    } finally {
      await db.prisma.$executeRawUnsafe(`DELETE FROM ClaudeRun WHERE id = 'run-inconnu'`);
    }
  });

  it("à la date de bascule : clé API avant, abonnement après (horloge injectée)", async () => {
    const i1 = await issue("avant");
    expect(await runs.claimNextRun({ now: new Date("2026-11-15T23:59:59.000Z"), env: READY })).toMatchObject({ id: i1.id, auth: "API" });
    expect((await stored(i1.id)).authMode).toBe("API");
    await runs.recordReport(i1.id, { events: [], status: "SUCCESS" });

    const i2 = await issue("après");
    expect(await runs.claimNextRun({ now: new Date("2026-11-16T00:00:00.000Z"), env: READY })).toMatchObject({ id: i2.id, auth: "SUBSCRIPTION" });
    expect((await stored(i2.id)).authMode).toBe("SUBSCRIPTION");
  });

  it("la bascule est journalisée une fois (jamais pour le tout premier enregistrement)", async () => {
    const i1 = await issue("avant");
    await runs.claimNextRun({ now: BEFORE, env: READY });
    expect(await events({ type: "AUTH_MODE_SWITCHED" })).toHaveLength(0);
    await runs.recordReport(i1.id, { events: [], status: "SUCCESS" });
    const i2 = await issue("après");
    await runs.claimNextRun({ now: AFTER, env: READY });
    await runs.recordReport(i2.id, { events: [], status: "SUCCESS" });
    await issue("encore");
    await runs.claimNextRun({ now: AFTER, env: READY });
    const sw = await events({ type: "AUTH_MODE_SWITCHED" });
    expect(sw).toHaveLength(1);
    expect(sw[0]).toMatchObject({ severity: "INFO", actor: "SYSTEM" });
  });

  it("bascule à l'épuisement du plafond API du mois (runs terminés avec coût)", async () => {
    await spend(100, "API", new Date("2026-11-02T10:00:00Z"));
    await spend(50, null, new Date("2026-11-03T10:00:00Z")); // un run d'avant la fonction compte comme API
    const i = await issue("après plafond");
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toMatchObject({ id: i.id, auth: "SUBSCRIPTION" });
    expect((await stored(i.id)).authMode).toBe("SUBSCRIPTION");
  });

  it("sous le plafond API : toujours la clé API", async () => {
    await spend(149, "API", new Date("2026-11-02T10:00:00Z"));
    await spend(500, "SUBSCRIPTION", new Date("2026-11-02T10:00:00Z")); // la dépense abonnement ne compte pas dans le plafond API
    const i = await issue("sous le plafond");
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toMatchObject({ id: i.id, auth: "API" });
  });

  it("abonnement requis mais non configuré : rien n'est pris, le run reste en file, alerte critique journalisée une seule fois", async () => {
    const i = await issue("bloquée");
    const manual = await issue("manuelle", REPO_B);
    for (let k = 0; k < 2; k++) expect(await runs.claimNextRun({ now: AFTER, env: NOT_READY })).toBeNull();
    for (const id of [i.id, manual.id]) expect(await stored(id)).toMatchObject({ status: "QUEUED", authMode: null, startedAt: null });
    const crit = await events({ type: "AUTH_MODE_SWITCHED", severity: "CRITICAL" });
    expect(crit).toHaveLength(1);
    expect(crit[0].message).toContain("MC_CLAUDE_SUBSCRIPTION_READY=1");
  });

  it("abonnement non configuré : jamais de repli sur l'API, même pour un run manuel, même au plafond API épuisé avant la date", async () => {
    await spend(150, "API", new Date("2026-11-02T10:00:00Z"));
    const i = await issue("pas de repli");
    expect(await runs.claimNextRun({ now: BEFORE, env: NOT_READY })).toBeNull();
    expect((await stored(i.id)).status).toBe("QUEUED");
  });

  it("abonnement configuré : servi avec auth SUBSCRIPTION", async () => {
    const i = await issue("abonnement");
    expect(await runs.claimNextRun({ now: AFTER, env: READY })).toMatchObject({ id: i.id, auth: "SUBSCRIPTION" });
    expect(await events({ severity: "CRITICAL" })).toHaveLength(0);
  });

  it("plafond de l'abonnement : un run automatique reste en file, un run manuel passe, avec une seule alerte", async () => {
    await db.prisma.autopilotPolicy.create({ data: { id: "default", authMode: "SUBSCRIPTION", subscriptionMonthlyBudgetUsd: 10 } });
    await spend(10, "SUBSCRIPTION", new Date("2026-11-18T10:00:00Z"));
    const auto = await issue("automatique", REPO_A, { auto: true });
    await new Promise((r) => setTimeout(r, 5));
    const manual = await issue("manuelle", REPO_B);
    expect(await runs.claimNextRun({ now: AFTER, env: READY })).toMatchObject({ id: manual.id, auth: "SUBSCRIPTION" });
    expect(await runs.claimNextRun({ now: AFTER, env: READY })).toBeNull();
    expect(await stored(auto.id)).toMatchObject({ status: "QUEUED", authMode: null });
    const budget = await events({ type: "BUDGET_REACHED" });
    expect(budget).toHaveLength(1);
    expect(budget[0]).toMatchObject({ rule: "CAP_GLOBAL_BUDGET", severity: "WARNING" });
  });

  it("run lié à une recommandation approuvée par l'autopilote : traité comme automatique", async () => {
    await db.prisma.autopilotPolicy.create({ data: { id: "default", authMode: "API", monthlyBudgetUsd: 10 } });
    await spend(10, "API", new Date("2026-11-02T10:00:00Z"));
    const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
    const linked = await issue("confiée par l'autopilote", REPO_A);
    const reco = await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f-auto", title: "Reco", claudeRunId: linked.id } });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: reco.id, approvedBy: "AUTOPILOT" } });
    const byUser = await issue("confiée par une personne", REPO_B);
    const reco2 = await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f-user", title: "Reco 2", claudeRunId: byUser.id } });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: reco2.id, approvedBy: "USER" } });
    expect((await runs.claimNextRun({ now: BEFORE, env: READY }))?.id).toBe(byUser.id);
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
    expect((await stored(linked.id)).status).toBe("QUEUED");
  });

  it("une vérification demandée par l'autopilote est bloquée au plafond comme un run automatique", async () => {
    await db.prisma.autopilotPolicy.create({ data: { id: "default", authMode: "API", monthlyBudgetUsd: 10 } });
    await spend(10, "API", new Date("2026-11-02T10:00:00Z"));
    const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
    const r = await review();
    const reco = await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f-rev", title: "Reco" } });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: reco.id, approvedBy: "AUTOPILOT", verifyRunId: r.id } });
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
    expect((await stored(r.id)).status).toBe("QUEUED");
  });

  it("réservation : dépense + plafond des runs automatiques en cours + plafond du nouveau run au-delà du plafond mensuel : le run attend", async () => {
    await db.prisma.autopilotPolicy.create({ data: { id: "default", authMode: "API", monthlyBudgetUsd: 17 } });
    await spend(10, "API", new Date("2026-11-02T10:00:00Z"));
    // Un run automatique déjà en cours (2 $ déjà dépensés, comptés dans la dépense du mois, sur son plafond de 5 $ : il peut encore dépenser 3 $) : 12 + 3 + 5 = 20 > 17.
    await issue("en cours", REPO_B, { auto: true, status: "RUNNING", authMode: "API", costUsd: 2, startedAt: new Date("2026-11-05T11:00:00Z") });
    const waiting = await issue("automatique", REPO_A, { auto: true });
    const manual = await issue("manuelle", "bkourouma/autre");
    expect((await runs.claimNextRun({ now: BEFORE, env: READY }))?.id).toBe(manual.id); // le run manuel n'est jamais retenu
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
    expect((await stored(waiting.id)).status).toBe("QUEUED");
    const budget = await events({ type: "BUDGET_REACHED" });
    expect(budget).toHaveLength(1);
    expect(budget[0].message).toContain("réservés");
  });

  it("réservation : le même run est servi quand la réservation tient dans le plafond, et un run manuel en cours ne réserve rien", async () => {
    await db.prisma.autopilotPolicy.create({ data: { id: "default", authMode: "API", monthlyBudgetUsd: 20 } });
    await spend(10, "API", new Date("2026-11-02T10:00:00Z"));
    await issue("en cours", REPO_B, { auto: true, status: "RUNNING", authMode: "API", costUsd: 2, startedAt: new Date("2026-11-05T11:00:00Z") });
    await issue("manuel en cours", "bkourouma/autre", { status: "RUNNING", authMode: "API", costUsd: 0, startedAt: new Date("2026-11-05T11:00:00Z") });
    const ok = await issue("automatique", REPO_A, { auto: true });
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toMatchObject({ id: ok.id, auth: "API" }); // la dépense du mois compte déjà les 2 $ du run en cours : 12 + 3 réservés + 5 = 20 <= 20
  });

  it("réservation en mode API puis abonnement avec abonnement prêt : le run qui ne tient pas passe en abonnement", async () => {
    await db.prisma.autopilotPolicy.create({ data: { id: "default", monthlyBudgetUsd: 150 } });
    await spend(148, "API", new Date("2026-11-02T10:00:00Z"));
    const auto = await issue("automatique", REPO_A, { auto: true });
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toMatchObject({ id: auto.id, auth: "SUBSCRIPTION" });
    expect(await stored(auto.id)).toMatchObject({ status: "RUNNING", authMode: "SUBSCRIPTION" });
    expect(await events({ type: "AUTH_MODE_SWITCHED" })).toHaveLength(0); // le mode global reste « API » : ce n'est pas une bascule
  });

  it("correction de CI de la PR d'une recommandation approuvée par l'autopilote : traitée comme automatique (sans poser le drapeau auto)", async () => {
    await db.prisma.autopilotPolicy.create({ data: { id: "default", authMode: "API", monthlyBudgetUsd: 10 } });
    await spend(10, "API", new Date("2026-11-02T10:00:00Z"));
    const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
    const prUrl = "https://github.com/bkourouma/abracodabra/pull/21";
    const reco = await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f-fix", title: "Reco", prUrl, prNumber: 21 } });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: reco.id, approvedBy: "AUTOPILOT" } });
    const fix = await db.prisma.claudeRun.create({ data: { kind: "PR_FIX", repo: REPO_A, projectId, title: "fix", branch: "claude/issue-21", prNumber: 21, prUrl } });
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
    expect(await stored(fix.id)).toMatchObject({ status: "QUEUED", auto: false });
    // Une correction pour la PR d'une personne passe malgré le plafond.
    const other = await db.prisma.claudeRun.create({ data: { kind: "PR_FIX", repo: REPO_B, projectId, title: "fix", branch: "claude/issue-22", prNumber: 22, prUrl: "https://github.com/bkourouma/immotopia/pull/22" } });
    expect((await runs.claimNextRun({ now: BEFORE, env: READY }))?.id).toBe(other.id);
  });

  it("recordReport d'un PR_REVIEW : le secret à cheval sur la limite est masqué AVANT la troncature", async () => {
    const r = await review();
    await runs.claimNextRun({ now: BEFORE, env: READY });
    // Le secret commence 10 caractères avant la limite : tronquer d’abord laisserait « ghp_AAAAAA » non masqué.
    const text = "a".repeat(runs.REVIEW_REPORT_MAX_CHARS - 11) + " ghp_" + "A".repeat(30);
    await runs.recordReport(r.id, { events: [], status: "SUCCESS", report: text });
    const row = await stored(r.id);
    expect(row.report).not.toContain("ghp_");
    expect(row.report?.length).toBeLessThanOrEqual(runs.REVIEW_REPORT_MAX_CHARS);
    expect(row.report?.endsWith("[masqué]")).toBe(true);
  });

  it("un run en attente derrière un run actif du même dépôt ne reçoit aucun mode", async () => {
    const older = await issue("ancien", REPO_A);
    await db.prisma.claudeRun.update({ where: { id: older.id }, data: { status: "RUNNING", startedAt: new Date(Date.now() - 60_000) } });
    // Le run suivant du même dépôt est ignoré dès la lecture des runs occupés : on vérifie donc seulement qu'il ne reçoit pas de mode.
    const waiting = await issue("en attente", REPO_A);
    expect(await runs.claimNextRun({ now: BEFORE, env: READY })).toBeNull();
    expect(await stored(waiting.id)).toMatchObject({ status: "QUEUED", authMode: null });
  });
});
