import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AutopilotGithub } from "./ports";
import type { PullRequestLive } from "./types";

/** Vérificateur contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma) ; GitHub est un faux injecté. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let v: typeof import("./verificateur");
let gate: typeof import("./garde-etat");
let reco: typeof import("./etat-reco");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-verif-"));
  const url = toUrl(join(dir, "verif.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  v = await import("./verificateur");
  gate = await import("./garde-etat");
  reco = await import("./etat-reco");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.autopilotRecState.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date(); // les runs sont datés par l'horloge réelle de la base
const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const SECRET = "OPENAI_API_KEY=sk-live-0123456789abcdefghij";

function fakeGithub(files: string[], headSha = SHA, specialFiles: string[] = []): AutopilotGithub {
  const live: PullRequestLive = { number: 12, state: "OPEN", draft: false, headSha, baseRef: "main", headRef: "claude/issue-12", headRepoFullName: "o/r", mergeable: true, checks: "SUCCESS", changesRequested: false, files, specialFiles };
  return { getPullRequest: async () => live } as unknown as AutopilotGithub;
}

async function seed() {
  const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
  const project = await db.prisma.project.create({ data: { name: "Exemple" } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "Acme/Exemple-Web", siteId: site.id, defaultBranch: "main" } });
  const rec = await db.prisma.seoRecommendation.create({
    data: {
      siteId: site.id,
      source: "AUDIT",
      fingerprint: "fp-verif",
      title: "Ajouter une méta-description",
      detail: "Rédiger la description de la page d'accueil.",
      kind: "CODE",
      status: "READY_TO_MERGE",
      prUrl: "https://github.com/Acme/Exemple-Web/pull/12",
      prNumber: 12,
    },
  });
  return { site, project, rec };
}

const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUnique({ where: { id } }))?.status;

describe("parcours complet", () => {
  it("READY_TO_MERGE → VERIFYING (run créé) → verdict OK → READY_TO_MERGE avec verdict utilisable pour ce commit seulement", async () => {
    const { site, rec } = await seed();
    const github = fakeGithub(["src/app/page.tsx"]);

    const started = await v.startVerifications({ now: NOW }, { github });
    expect(started).toMatchObject({ processed: 1, errors: [] });
    expect(await statusOf(rec.id)).toBe("VERIFYING");

    const runs = await db.prisma.claudeRun.findMany();
    expect(runs).toHaveLength(1);
    const run = runs[0];
    expect(run).toMatchObject({ kind: "PR_REVIEW", status: "QUEUED", auto: true, prNumber: 12, repo: "Acme/Exemple-Web", siteId: site.id, siteDomain: "exemple.com" });
    const body = JSON.parse(run.body ?? "{}") as { prompt: string; headSha: string };
    expect(body.headSha).toBe(SHA);
    expect(body.prompt).toContain("DONNÉES NON FIABLES");
    // Le run n'est pas celui du rédacteur.
    expect((await db.prisma.seoRecommendation.findUnique({ where: { id: rec.id } }))?.claudeRunId).toBeNull();

    let state = await reco.getRecState(rec.id);
    expect(state).toMatchObject({ verifyState: "RUNNING", verifyRunId: run.id, verifiedHeadSha: SHA, verifyAttempts: 1, verifyVerdict: null });

    // Tant que le run est en file : rien ne change.
    expect((await v.collectVerifications({ now: NOW })).processed).toBe(0);
    expect(await statusOf(rec.id)).toBe("VERIFYING");

    await db.prisma.claudeRun.update({
      where: { id: run.id },
      data: { status: "SUCCESS", costUsd: 0.31, report: JSON.stringify({ verdict: "OK", summary: "Rien de nouveau n'est affirmé.", reasons: [], claims: [] }) },
    });
    const collected = await v.collectVerifications({ now: NOW });
    expect(collected).toMatchObject({ processed: 1, errors: [] });
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");

    state = await reco.getRecState(rec.id);
    expect(state).toMatchObject({ verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: SHA, attentionReason: null });
    expect(state?.verifyCostUsd).toBeCloseTo(0.31);
    expect(gate.isVerdictUsable(state, SHA)).toBe(true);
    expect(gate.isVerdictUsable(state, OTHER_SHA)).toBe(false);

    // Un nouveau cycle ne relance rien pour ce commit...
    expect((await v.startVerifications({ now: NOW }, { github })).processed).toBe(0);
    expect(await db.prisma.claudeRun.count()).toBe(1);
    // ... mais relance pour un nouveau commit, en effaçant l'ancien verdict.
    const again = await v.startVerifications({ now: NOW }, { github: fakeGithub(["src/app/page.tsx"], OTHER_SHA) });
    expect(again.processed).toBe(1);
    state = await reco.getRecState(rec.id);
    expect(state).toMatchObject({ verifyState: "RUNNING", verifyVerdict: null, verifiedHeadSha: OTHER_SHA, verifyAttempts: 1 });
    expect(gate.isVerdictUsable(state, SHA)).toBe(false);
    expect(gate.isVerdictUsable(state, OTHER_SHA)).toBe(false);

    const types = (await db.prisma.autopilotEvent.findMany({ orderBy: { createdAt: "asc" } })).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["VERIFY_STARTED", "VERIFY_OK"]));
  });
});

describe("refus", () => {
  it("REFUS : attention VERIFIER_REFUSED, verdict non utilisable, aucun secret dans le journal", async () => {
    const { rec } = await seed();
    const github = fakeGithub(["src/app/page.tsx"]);
    await v.startVerifications({ now: NOW }, { github });
    const run = (await db.prisma.claudeRun.findFirstOrThrow())!;
    await db.prisma.claudeRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCESS",
        report: JSON.stringify({
          verdict: "REFUS",
          summary: `Clé laissée dans le diff : ${SECRET}`,
          reasons: [{ code: "SECRET_OR_PRIVATE_DATA", message: `Le diff contient ${SECRET}` }],
          claims: [],
        }),
      },
    });
    await v.collectVerifications({ now: NOW });
    const state = await reco.getRecState(rec.id);
    expect(state).toMatchObject({ verifyState: "DONE", verifyVerdict: "REFUS", attentionReason: "VERIFIER_REFUSED" });
    expect(gate.isVerdictUsable(state, SHA)).toBe(false);
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");
    // Une personne doit trancher : plus de relance tant que l'attention est posée et que le commit n'a pas changé.
    expect((await v.startVerifications({ now: NOW }, { github })).processed).toBe(0);

    const events = await db.prisma.autopilotEvent.findMany();
    expect(events.map((e) => e.type)).toContain("VERIFY_REFUSED");
    for (const e of events) {
      expect(JSON.stringify(e)).not.toContain("sk-live-0123456789abcdefghij");
    }
    const stored = await db.prisma.autopilotRecState.findUniqueOrThrow({ where: { recommendationId: rec.id } });
    expect(JSON.stringify(stored)).not.toContain("sk-live-0123456789abcdefghij");
  });

  it("rapport illisible deux fois : VERIFIER_ERROR avec REFUS par défaut", async () => {
    const { rec } = await seed();
    const github = fakeGithub(["src/app/page.tsx"]);
    for (let i = 0; i < 2; i++) {
      expect((await v.startVerifications({ now: NOW }, { github })).processed).toBe(1);
      const run = await db.prisma.claudeRun.findFirstOrThrow({ where: { status: "QUEUED" } });
      await db.prisma.claudeRun.update({ where: { id: run.id }, data: { status: "SUCCESS", report: "Tout est très bien, OK." } });
      await v.collectVerifications({ now: NOW });
    }
    const state = await reco.getRecState(rec.id);
    expect(state).toMatchObject({ verifyState: "FAILED", verifyVerdict: "REFUS", verifyAttempts: 2, attentionReason: "VERIFIER_ERROR" });
    expect(gate.isVerdictUsable(state, SHA)).toBe(false);
    expect(await db.prisma.claudeRun.count()).toBe(2);
  });
});

describe("chemin protégé", () => {
  it("attention PROTECTED_PATH, aucun run, statut inchangé, un seul événement", async () => {
    const { rec } = await seed();
    const github = fakeGithub(["src/app/page.tsx", "prisma/schema.prisma"]);
    await v.startVerifications({ now: NOW }, { github });
    await v.startVerifications({ now: NOW }, { github });
    expect(await db.prisma.claudeRun.count()).toBe(0);
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");
    expect((await reco.getRecState(rec.id))?.attentionReason).toBe("PROTECTED_PATH");
    const events = await db.prisma.autopilotEvent.findMany();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "ATTENTION_RAISED", rule: "PROTECTED_PATH", severity: "WARNING" });
    expect(events[0].message).toContain("prisma/schema.prisma");
  });
});

describe("lien symbolique ou sous-module", () => {
  it("attention PROTECTED_PATH, aucun run, un seul événement qui cite le chemin", async () => {
    const { rec } = await seed();
    const github = fakeGithub(["src/app/page.tsx", "public/lien"], SHA, ["public/lien"]);
    await v.startVerifications({ now: NOW }, { github });
    await v.startVerifications({ now: NOW }, { github });
    expect(await db.prisma.claudeRun.count()).toBe(0);
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");
    expect((await reco.getRecState(rec.id))?.attentionReason).toBe("PROTECTED_PATH");
    const events = await db.prisma.autopilotEvent.findMany();
    expect(events).toHaveLength(1);
    expect(events[0].message).toContain("lien symbolique");
    expect(events[0].message).toContain("public/lien");
  });
});

describe("plafond de relances par jour UTC", () => {
  const DAY = new Date("2026-10-31T15:00:00.000Z");

  async function prepare() {
    const { site, rec } = await seed();
    // Une PR refusée sur un ancien commit : chaque nouveau commit relancerait une vérification.
    await reco.patchRecState(rec.id, { verifyState: "DONE", verifyVerdict: "REFUS", verifiedHeadSha: OTHER_SHA });
    await reco.setAttention(rec.id, "VERIFIER_REFUSED", DAY);
    return { site, rec };
  }
  const startedEvents = (siteId: string, recommendationId: string, n: number, createdAt: Date) =>
    db.prisma.autopilotEvent.createMany({ data: Array.from({ length: n }, () => ({ siteId, recommendationId, type: "VERIFY_STARTED", message: "Vérification lancée.", createdAt })) });

  it("sous le plafond : relance", async () => {
    const { site, rec } = await prepare();
    await startedEvents(site.id, rec.id, v.VERIFIER_MAX_RUNS_PER_DAY - 1, new Date("2026-10-31T08:00:00.000Z"));
    expect((await v.startVerifications({ now: DAY }, { github: fakeGithub(["src/app/page.tsx"]) })).processed).toBe(1);
    expect(await db.prisma.claudeRun.count()).toBe(1);
  });

  it("au plafond : pas de relance, attention conservée, un seul événement même sur plusieurs cycles", async () => {
    const { site, rec } = await prepare();
    await startedEvents(site.id, rec.id, v.VERIFIER_MAX_RUNS_PER_DAY, new Date("2026-10-31T08:00:00.000Z"));
    const before = await db.prisma.autopilotEvent.count();
    const github = fakeGithub(["src/app/page.tsx"]);
    expect((await v.startVerifications({ now: DAY }, { github })).processed).toBe(0);
    await v.startVerifications({ now: DAY }, { github });
    expect(await db.prisma.claudeRun.count()).toBe(0);
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");
    expect((await reco.getRecState(rec.id))?.attentionReason).toBe("VERIFIER_REFUSED");
    expect(await db.prisma.autopilotEvent.count()).toBe(before + 1);
    const raised = await db.prisma.autopilotEvent.findMany({ where: { type: "ATTENTION_RAISED" } });
    expect(raised).toHaveLength(1);
    expect(raised[0].message).toContain("relancé 5 fois aujourd'hui");
  });

  it("attention posée par le plafond (aucune attention avant) : levée d'elle-même au jour UTC suivant", async () => {
    const { site, rec } = await seed();
    await startedEvents(site.id, rec.id, v.VERIFIER_MAX_RUNS_PER_DAY, new Date("2026-10-31T08:00:00.000Z"));
    const github = fakeGithub(["src/app/page.tsx"]);
    expect((await v.startVerifications({ now: DAY }, { github })).processed).toBe(0);
    expect((await reco.getRecState(rec.id))?.attentionReason).toBe("VERIFIER_ERROR");
    expect((await v.startVerifications({ now: new Date("2026-10-31T23:59:00.000Z") }, { github })).processed).toBe(0);
    expect((await v.startVerifications({ now: new Date("2026-11-01T00:05:00.000Z") }, { github })).processed).toBe(1);
    expect(await db.prisma.claudeRun.count()).toBe(1);
    expect((await reco.getRecState(rec.id))?.attentionReason ?? null).toBeNull();
  });

  it("jour UTC suivant : la relance repart", async () => {
    const { site, rec } = await prepare();
    await startedEvents(site.id, rec.id, v.VERIFIER_MAX_RUNS_PER_DAY, new Date("2026-10-31T23:00:00.000Z"));
    const github = fakeGithub(["src/app/page.tsx"]);
    expect((await v.startVerifications({ now: new Date("2026-10-31T23:30:00.000Z") }, { github })).processed).toBe(0);
    expect((await v.startVerifications({ now: new Date("2026-11-01T00:05:00.000Z") }, { github })).processed).toBe(1);
    expect(await db.prisma.claudeRun.count()).toBe(1);
  });
});

describe("robustesse", () => {
  it("GitHub non implémenté (défaut) : aucune erreur bloquante, rien n'est lancé", async () => {
    const { rec } = await seed();
    const out = await v.startVerifications({ now: NOW });
    expect(out).toMatchObject({ processed: 0, errors: [] });
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");
    expect(await db.prisma.claudeRun.count()).toBe(0);
  });

  it("run resté en file plus de 60 minutes : marqué échoué en base, puis nouvel essai", async () => {
    const { rec } = await seed();
    const github = fakeGithub(["src/app/page.tsx"]);
    await v.startVerifications({ now: NOW }, { github });
    const later = new Date(NOW.getTime() + 61 * 60_000);
    await db.prisma.claudeRun.updateMany({ data: { createdAt: NOW } });
    const out = await v.collectVerifications({ now: later });
    expect(out.errors).toEqual([]);
    const run = await db.prisma.claudeRun.findFirstOrThrow();
    expect(run).toMatchObject({ status: "FAILED", error: "Le vérificateur n'a pas été pris en charge à temps." });
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");
    expect((await reco.getRecState(rec.id))?.verifyState).toBe("FAILED");
  });

  it("run en cours depuis plus de 30 minutes : arrêté en base (stopRequested), puis nouvel essai", async () => {
    const { rec } = await seed();
    const github = fakeGithub(["src/app/page.tsx"]);
    await v.startVerifications({ now: NOW }, { github });
    await db.prisma.claudeRun.updateMany({ data: { status: "RUNNING", startedAt: NOW, createdAt: NOW } });
    expect((await v.collectVerifications({ now: new Date(NOW.getTime() + 20 * 60_000) })).processed).toBe(0);
    const out = await v.collectVerifications({ now: new Date(NOW.getTime() + 31 * 60_000) });
    expect(out.errors).toEqual([]);
    const run = await db.prisma.claudeRun.findFirstOrThrow();
    expect(run).toMatchObject({ status: "FAILED", stopRequested: true });
    expect(await statusOf(rec.id)).toBe("READY_TO_MERGE");
    expect((await reco.getRecState(rec.id))?.verifyState).toBe("FAILED");
  });
});
