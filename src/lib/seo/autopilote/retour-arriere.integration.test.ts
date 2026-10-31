import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotGithub, MergeRefusalReason, WorkflowRunLive } from "./ports";
import type { PullRequestLive } from "./types";

/** Retour arrière contre une VRAIE base SQLite temporaire, avec un faux port GitHub (aucun appel réseau). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let r: typeof import("./retour-arriere");
let st: typeof import("./etat-reco");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-retour-"));
  const url = toUrl(join(dir, "retour.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  r = await import("./retour-arriere");
  st = await import("./etat-reco");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.autopilotRecState.deleteMany();
  await db.prisma.autopilotSitePolicy.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const T0 = new Date("2026-10-31T12:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const ORIGINAL_PR = 7;
const REVERT_PR = 99;
const FILES = ["src/app/page.tsx", "src/content/a.md"];

interface FakeConfig {
  originalFiles: PullRequestLive["files"];
  originalTruncated: boolean;
  found: { number: number; url: string; headRef: string; headSha: string }[] | Error;
  revert: Partial<PullRequestLive> | null;
  merge: { merged: boolean; commitSha: string | null; message: string; reason?: MergeRefusalReason };
  mergeInfo: { merged: boolean; commitSha: string | null; mergedAt: Date | null };
  runs: WorkflowRunLive[];
  createError: unknown;
}

function fakeGithub(over: Partial<FakeConfig> = {}) {
  const cfg: FakeConfig = {
    originalFiles: FILES,
    originalTruncated: false,
    found: [],
    revert: { state: "OPEN", checks: "PENDING", mergeable: true, files: FILES, headSha: "revhead1", draft: false },
    merge: { merged: true, commitSha: "revmerge1", message: "ok" },
    mergeInfo: { merged: true, commitSha: "revmerge1", mergedAt: at(5) },
    runs: [],
    createError: null,
    ...over,
  };
  const live = (number: number, files: PullRequestLive["files"], extra: Partial<PullRequestLive>): PullRequestLive => ({
    number,
    headRef: "claude/x",
    headRepoFullName: "acme/site",
    state: "OPEN",
    draft: false,
    headSha: "h",
    baseRef: "main",
    mergeable: true,
    checks: "SUCCESS",
    changesRequested: false,
    files,
    specialFiles: [],
    ...extra,
  });
  const calls = {
    createRevertPullRequest: vi.fn<AutopilotGithub["createRevertPullRequest"]>(async () => {
      if (cfg.createError) throw cfg.createError;
      return { number: REVERT_PR, url: `https://github.com/acme/site/pull/${REVERT_PR}`, headSha: "revhead1" };
    }),
    getPullRequest: vi.fn<AutopilotGithub["getPullRequest"]>(async (_repo, number) => {
      if (number === ORIGINAL_PR) return live(ORIGINAL_PR, cfg.originalFiles, { state: "MERGED", filesTruncated: cfg.originalTruncated });
      if (number === REVERT_PR) return cfg.revert === null ? null : live(REVERT_PR, FILES, cfg.revert);
      return null;
    }),
    mergePullRequest: vi.fn<AutopilotGithub["mergePullRequest"]>(async () => cfg.merge),
    getMergeInfo: vi.fn(async () => cfg.mergeInfo),
    listWorkflowRuns: vi.fn<AutopilotGithub["listWorkflowRuns"]>(async () => cfg.runs),
    closePullRequest: vi.fn<AutopilotGithub["closePullRequest"]>(async () => undefined),
    getDefaultBranch: vi.fn(async () => "main"),
    findOpenPullRequestsByHeadPrefix: vi.fn<AutopilotGithub["findOpenPullRequestsByHeadPrefix"]>(async () => {
      if (cfg.found instanceof Error) throw cfg.found;
      return cfg.found;
    }),
  };
  return { cfg, calls, github: calls as unknown as AutopilotGithub };
}

const run = (over: Partial<WorkflowRunLive> = {}): WorkflowRunLive => ({
  id: 1,
  name: "Deploy",
  status: "COMPLETED",
  conclusion: "SUCCESS",
  url: "https://github.com/acme/site/actions/runs/9",
  ...over,
});

let n = 0;
async function seed(opts: { status?: string; state?: Record<string, unknown>; prNumber?: number | null } = {}) {
  const site = await db.prisma.site.create({ data: { name: `s${++n}`, domain: `site${n}.exemple.com`, scopeValue: `site${n}.exemple.com` } });
  const project = await db.prisma.project.create({ data: { name: `P${n}` } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: `acme/site${n}`, siteId: site.id, defaultBranch: "main" } });
  const reco = await db.prisma.seoRecommendation.create({
    data: {
      siteId: site.id,
      source: "AUDIT",
      fingerprint: `f${n}`,
      title: `Reco ${n}`,
      status: opts.status ?? "DEPLOYING",
      prNumber: opts.prNumber === undefined ? ORIGINAL_PR : opts.prNumber,
      prUrl: `https://github.com/acme/site/pull/${ORIGINAL_PR}`,
    },
  });
  await st.patchRecState(reco.id, {
    mergedBy: "AUTOPILOT",
    mergedAt: at(-30),
    mergeCommitSha: "origmerge",
    deployState: "FAILED",
    deployFinishedAt: at(-20),
    deployRunUrl: "https://github.com/acme/site/actions/runs/1",
    postDeployState: "PENDING",
    attentionReason: "DEPLOY_FAILED",
    ...((opts.state ?? {}) as object),
  });
  return { site, reco };
}

const events = async (id: string, type?: string) => db.prisma.autopilotEvent.findMany({ where: { recommendationId: id, ...(type ? { type } : {}) } });
const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;
const pausedAt = async (siteId: string) => (await db.prisma.autopilotSitePolicy.findUnique({ where: { siteId } }))?.pausedAt ?? null;

describe("runRollbacks : parcours complet", () => {
  it("PR d'annulation, contrôles, fusion épinglée, déploiement, ROLLED_BACK, site suspendu, sans bruit répété", async () => {
    const { site, reco } = await seed();
    const gh = fakeGithub();

    // 1. Création : site suspendu AVANT la PR, une seule PR.
    const r1 = await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(r1).toMatchObject({ processed: 1, errors: [] });
    expect(gh.calls.createRevertPullRequest).toHaveBeenCalledTimes(1);
    const [repo, num, body] = gh.calls.createRevertPullRequest.mock.calls[0]!;
    expect(repo).toBe(`acme/site${n}`);
    expect(num).toBe(ORIGINAL_PR);
    expect(body.title).toContain("Annulation automatique");
    expect(body.body).toContain("déploiement a échoué");
    expect(await pausedAt(site.id)).toEqual(at(0));
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "PR_OPEN", rollbackPrNumber: REVERT_PR, rollbackAt: at(0), rollbackPrUrl: expect.stringContaining("/pull/99") });
    expect(await events(reco.id, "SITE_PAUSED")).toHaveLength(1);
    const started = await events(reco.id, "ROLLBACK_STARTED");
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ severity: "WARNING", prUrl: expect.stringContaining("/pull/99") });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // 2. Contrôles en cours : on attend, rien ne se duplique.
    const total = (await events(reco.id)).length;
    await r.runRollbacks({ now: at(2) }, { github: gh.github });
    await r.runRollbacks({ now: at(3) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).toHaveBeenCalledTimes(1);
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
    expect((await events(reco.id)).length).toBe(total);

    // 3. Contrôles verts : fusion squash épinglée sur le commit de tête.
    gh.cfg.revert = { ...gh.cfg.revert!, checks: "SUCCESS" };
    await r.runRollbacks({ now: at(4) }, { github: gh.github });
    expect(gh.calls.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(gh.calls.mergePullRequest).toHaveBeenCalledWith(`acme/site${n}`, REVERT_PR, { sha: "revhead1", method: "squash" });
    expect((await st.getRecState(reco.id))!.rollbackState).toBe("MERGED");

    // 4. Déploiement du retour arrière en cours, puis réussi.
    gh.cfg.runs = [run({ status: "IN_PROGRESS", conclusion: null })];
    await r.runRollbacks({ now: at(6) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect(gh.calls.listWorkflowRuns).toHaveBeenCalledWith(`acme/site${n}`, { sha: "revmerge1", branch: "main" });

    gh.cfg.runs = [run()];
    await r.runRollbacks({ now: at(8) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("ROLLED_BACK");
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "DONE", attentionReason: "ROLLED_BACK" });
    const done = await events(reco.id, "ROLLBACK_DONE");
    expect(done).toHaveLength(1);
    expect(done[0]!.severity).toBe("WARNING");
    expect(await events(reco.id, "ATTENTION_RAISED")).toHaveLength(1);
    expect(await pausedAt(site.id)).toEqual(at(0)); // toujours suspendu, date d'origine conservée
    expect(await events(reco.id, "SITE_PAUSED")).toHaveLength(1);

    // 5. Rejeu : jamais retraitée.
    const count = (await events(reco.id)).length;
    Object.values(gh.calls).forEach((f) => f.mockClear());
    const again = await r.runRollbacks({ now: at(20) }, { github: gh.github });
    expect(again.processed).toBe(0);
    expect(Object.values(gh.calls).every((f) => f.mock.calls.length === 0)).toBe(true);
    expect((await events(reco.id)).length).toBe(count);
  });

  it("le motif du contrôle en ligne figure dans la PR d'annulation", async () => {
    const { reco } = await seed({
      state: {
        deployState: "SUCCEEDED",
        postDeployState: "FAILED",
        postDeployAt: at(-5),
        postDeployResult: { ok: false, checkedAt: at(-5).toISOString(), findings: [{ check: "PAGE_5XX", url: "https://x/", ok: false, message: "Erreur serveur 500." }] },
        attentionReason: "POSTCHECK_FAILED",
      },
    });
    const gh = fakeGithub();
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest.mock.calls[0]![2].body).toContain("Erreur serveur 500.");
    expect((await st.getRecState(reco.id))!.rollbackState).toBe("PR_OPEN");
  });

  it("une revert déjà fusionnée par quelqu'un passe à MERGED ; sans workflow, succès après la tolérance", async () => {
    const { reco } = await seed();
    const gh = fakeGithub({ revert: { state: "MERGED", checks: "SUCCESS" }, runs: [] });
    await r.runRollbacks({ now: at(0) }, { github: gh.github }); // création
    await r.runRollbacks({ now: at(1) }, { github: gh.github }); // PR_OPEN -> MERGED
    expect((await st.getRecState(reco.id))!.rollbackState).toBe("MERGED");
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
    // fusionnée à at(5) : encore dans la tolérance de 10 minutes
    await r.runRollbacks({ now: at(10) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    await r.runRollbacks({ now: at(16) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("ROLLED_BACK");
  });

  it("un refus STALE_SHA est réessayé au cycle suivant", async () => {
    const { reco } = await seed();
    const gh = fakeGithub({ revert: { checks: "SUCCESS", mergeable: true, headSha: "h1" } });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    gh.cfg.merge = { merged: false, commitSha: null, message: "head modified", reason: "STALE_SHA" };
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    expect((await st.getRecState(reco.id))!.rollbackState).toBe("PR_OPEN");
    expect(await events(reco.id, "ROLLBACK_FAILED")).toHaveLength(0);
    gh.cfg.merge = { merged: true, commitSha: "revmerge1", message: "ok" };
    await r.runRollbacks({ now: at(2) }, { github: gh.github });
    expect((await st.getRecState(reco.id))!.rollbackState).toBe("MERGED");
  });

  it("le déploiement du retour arrière dépasse le délai : attention une seule fois, on continue d'attendre", async () => {
    const { reco } = await seed({ state: { rollbackState: "MERGED", rollbackPrNumber: REVERT_PR, rollbackPrUrl: "https://github.com/acme/site/pull/99", rollbackAt: at(0) } });
    const gh = fakeGithub({ runs: [run({ status: "IN_PROGRESS", conclusion: null })], mergeInfo: { merged: true, commitSha: "revmerge1", mergedAt: at(0) } });
    await r.runRollbacks({ now: at(40) }, { github: gh.github });
    await r.runRollbacks({ now: at(50) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ attentionReason: "DEPLOY_TIMEOUT", rollbackState: "MERGED" });
    expect(await events(reco.id, "DEPLOY_TIMEOUT")).toHaveLength(1);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    gh.cfg.runs = [run()];
    await r.runRollbacks({ now: at(60) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("ROLLED_BACK");
  });
});

describe("runRollbacks : échecs", () => {
  async function expectFailed(recId: string, siteId: string, errorPart: string) {
    expect(await statusOf(recId)).toBe("FAILED");
    const state = await st.getRecState(recId);
    expect(state).toMatchObject({ rollbackState: "FAILED", attentionReason: "ROLLBACK_FAILED" });
    const failed = await events(recId, "ROLLBACK_FAILED");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.severity).toBe("CRITICAL");
    expect(failed[0]!.message).toContain(errorPart);
    const raised = await events(recId, "ATTENTION_RAISED");
    expect(raised).toHaveLength(1);
    expect(raised[0]!.severity).toBe("CRITICAL");
    expect(await pausedAt(siteId)).not.toBeNull();
    const row = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: recId } });
    expect(row.lastError).toContain(errorPart);
  }

  it("fichiers différents : PR d'annulation fermée, FAILED, ROLLBACK_FAILED critique, site suspendu", async () => {
    const { site, reco } = await seed();
    const gh = fakeGithub({ revert: { files: [...FILES, "package.json"], checks: "SUCCESS" } });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(gh.calls.closePullRequest).toHaveBeenCalledTimes(1);
    expect(gh.calls.closePullRequest.mock.calls[0]![1]).toBe(REVERT_PR);
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
    await expectFailed(reco.id, site.id, "fichiers");
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackPrNumber: REVERT_PR });

    // Rejeu : rien de plus (ni seconde PR, ni second journal).
    Object.values(gh.calls).forEach((f) => f.mockClear());
    await r.runRollbacks({ now: at(5) }, { github: gh.github });
    expect(Object.values(gh.calls).every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(await events(reco.id, "ROLLBACK_FAILED")).toHaveLength(1);
  });

  it("fichiers différents découverts au moment de fusionner : fermeture et échec", async () => {
    const { site, reco } = await seed();
    const gh = fakeGithub();
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    gh.cfg.revert = { checks: "SUCCESS", files: ["autre.md"] };
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
    expect(gh.calls.closePullRequest).toHaveBeenCalledTimes(1);
    await expectFailed(reco.id, site.id, "fichiers");
  });

  it("contrôles de la PR d'annulation en échec", async () => {
    const { site, reco } = await seed();
    const gh = fakeGithub({ revert: { checks: "FAILURE" } });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    await r.runRollbacks({ now: at(2) }, { github: gh.github });
    await expectFailed(reco.id, site.id, "contrôles");
    expect(gh.calls.closePullRequest).not.toHaveBeenCalled(); // laissée ouverte pour une personne
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
  });

  it("contrôles jamais terminés : attente puis échec après 30 minutes", async () => {
    const { site, reco } = await seed();
    const gh = fakeGithub({ revert: { checks: "PENDING" } });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    await r.runRollbacks({ now: at(29) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    gh.cfg.revert = { checks: "NONE" };
    await r.runRollbacks({ now: at(31) }, { github: gh.github });
    await expectFailed(reco.id, site.id, "30 minutes");
  });

  it("PR d'annulation fermée sans fusion", async () => {
    const { site, reco } = await seed();
    const gh = fakeGithub();
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    gh.cfg.revert = { state: "CLOSED" };
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    await expectFailed(reco.id, site.id, "fermée");
  });

  it("conflit ou fusion refusée", async () => {
    const a = await seed();
    const ghA = fakeGithub({ revert: { mergeable: false, checks: "SUCCESS" } });
    await r.runRollbacks({ now: at(0) }, { github: ghA.github });
    await r.runRollbacks({ now: at(1) }, { github: ghA.github });
    await expectFailed(a.reco.id, a.site.id, "conflit");

    const b = await seed();
    const ghB = fakeGithub({ revert: { mergeable: true, checks: "SUCCESS" }, merge: { merged: false, commitSha: null, message: "protection de branche", reason: "REFUSED" } });
    await r.runRollbacks({ now: at(0) }, { github: ghB.github });
    await r.runRollbacks({ now: at(1) }, { github: ghB.github });
    await expectFailed(b.reco.id, b.site.id, "protection de branche");
  });

  it("déploiement du retour arrière en échec", async () => {
    const { site, reco } = await seed({ state: { rollbackState: "MERGED", rollbackPrNumber: REVERT_PR, rollbackAt: at(0) } });
    const gh = fakeGithub({ runs: [run({ conclusion: "FAILURE" })] });
    await r.runRollbacks({ now: at(10) }, { github: gh.github });
    await expectFailed(reco.id, site.id, "déploiement du retour arrière");
  });

  it("création refusée de façon définitive : échec ; erreur réseau : réessai sans rien perdre", async () => {
    const a = await seed();
    const ghA = fakeGithub({ createError: Object.assign(new Error("Impossible d'annuler ce commit"), { status: 422 }) });
    await r.runRollbacks({ now: at(0) }, { github: ghA.github });
    await expectFailed(a.reco.id, a.site.id, "Impossible d'annuler");

    const b = await seed();
    const ghB = fakeGithub({ createError: new Error("ECONNRESET") });
    const out = await r.runRollbacks({ now: at(0) }, { github: ghB.github });
    expect(out.errors.join(" ")).toContain("ECONNRESET");
    // Marque d'intention posée avant la création : l'erreur est ambiguë (la PR a peut-être été créée).
    expect(await st.getRecState(b.reco.id)).toMatchObject({ rollbackState: "PR_OPEN", rollbackPrNumber: null, rollbackAt: at(0) });
    expect(await pausedAt(b.site.id)).not.toBeNull(); // prudence : suspendu avant même la PR
    expect(await statusOf(b.reco.id)).toBe("DEPLOYING");
    ghB.cfg.createError = null;
    await r.runRollbacks({ now: at(2) }, { github: ghB.github });
    // Au cycle suivant : recherche d'une PR existante (aucune), puis création unique.
    expect(ghB.calls.findOpenPullRequestsByHeadPrefix).toHaveBeenCalledWith(`acme/site${n}`, `revert-${ORIGINAL_PR}-`);
    expect(await st.getRecState(b.reco.id)).toMatchObject({ rollbackState: "PR_OPEN", rollbackPrNumber: REVERT_PR });
    expect(ghB.calls.createRevertPullRequest).toHaveBeenCalledTimes(2); // 1 échec réseau + 1 réussite : une seule PR créée
    expect(await events(b.reco.id, "SITE_PAUSED")).toHaveLength(1);
  });

  it("une erreur réseau qui dure plus de 30 minutes après l'échec devient un échec du retour arrière", async () => {
    const { site, reco } = await seed({ state: { deployFinishedAt: at(-40) } });
    const gh = fakeGithub({ createError: new Error("ETIMEDOUT") });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    await expectFailed(reco.id, site.id, "ETIMEDOUT");
  });

  it("PR d'origine inconnue : échec", async () => {
    const { site, reco } = await seed({ prNumber: null });
    const gh = fakeGithub();
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).not.toHaveBeenCalled();
    await expectFailed(reco.id, site.id, "inconnue");
  });
});

describe("runRollbacks : garde-fous", () => {
  it("ne crée jamais une seconde PR de retour arrière", async () => {
    const { reco } = await seed({ state: { rollbackPrNumber: REVERT_PR, rollbackPrUrl: "https://github.com/acme/site/pull/99", rollbackState: null } });
    const gh = fakeGithub({ revert: { checks: "PENDING" } });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).not.toHaveBeenCalled();
    expect((await st.getRecState(reco.id))!.rollbackState).toBe("PR_OPEN");
  });

  it("une fusion à la main n'est jamais annulée", async () => {
    const a = await seed({ state: { mergedBy: "USER" } });
    const b = await seed({ state: { mergedBy: null, mergedAt: null } });
    const gh = fakeGithub();
    const out = await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(out.processed).toBe(0);
    expect(Object.values(gh.calls).every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(await db.prisma.autopilotSitePolicy.count()).toBe(0);
    expect(await statusOf(a.reco.id)).toBe("DEPLOYING");
    expect(await statusOf(b.reco.id)).toBe("DEPLOYING");
  });

  it("une recommandation déjà ROLLED_BACK ou FAILED n'est jamais retraitée", async () => {
    await seed({ status: "ROLLED_BACK", state: { rollbackState: "PR_OPEN", rollbackPrNumber: REVERT_PR } });
    await seed({ status: "FAILED", state: { rollbackState: "MERGED", rollbackPrNumber: REVERT_PR } });
    await seed({ status: "MERGED" });
    const gh = fakeGithub();
    const out = await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(out.processed).toBe(0);
    expect(Object.values(gh.calls).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("un déploiement ou un contrôle encore en cours ne déclenche rien", async () => {
    await seed({ state: { deployState: "TIMEOUT" } });
    await seed({ state: { deployState: "SUCCEEDED", postDeployState: "PENDING" } });
    const gh = fakeGithub();
    const out = await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(out.processed).toBe(0);
    expect(gh.calls.createRevertPullRequest).not.toHaveBeenCalled();
  });

  it("reprend une conclusion interrompue (rollbackState DONE mais statut encore DEPLOYING)", async () => {
    const { site, reco } = await seed({ state: { rollbackState: "DONE", rollbackPrNumber: REVERT_PR } });
    const gh = fakeGithub();
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("ROLLED_BACK");
    expect(await pausedAt(site.id)).not.toBeNull();
    expect(await events(reco.id, "ROLLBACK_DONE")).toHaveLength(1);
    expect(Object.values(gh.calls).every((f) => f.mock.calls.length === 0)).toBe(true);
  });
});

describe("runRollbacks : comparaison des fichiers", () => {
  it("renommages : l'ancien chemin compte, un même ensemble est accepté quel que soit le format", async () => {
    const { reco } = await seed();
    const gh = fakeGithub({
      originalFiles: [{ path: "src/new.md", previousPath: "src/old.md" }, "src/page.tsx"],
      revert: { checks: "SUCCESS", mergeable: true, files: ["src/page.tsx", "src/old.md", { path: "src/new.md" }] },
    });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    expect(gh.calls.mergePullRequest).toHaveBeenCalledTimes(1);
    expect((await st.getRecState(reco.id))!.rollbackState).toBe("MERGED");
  });

  it("renommage non annulé (ancien chemin manquant) : fermeture et échec", async () => {
    const { reco } = await seed();
    const gh = fakeGithub({
      originalFiles: [{ path: "src/new.md", previousPath: "src/old.md" }],
      revert: { checks: "SUCCESS", files: ["src/new.md"] },
    });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(gh.calls.closePullRequest).toHaveBeenCalledTimes(1);
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe("FAILED");
  });

  it("liste de fichiers tronquée (PR d'origine) : échec prudent, jamais de fusion", async () => {
    const { reco } = await seed();
    const gh = fakeGithub({ originalTruncated: true, revert: { checks: "SUCCESS" } });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
    expect(gh.calls.closePullRequest).toHaveBeenCalledTimes(1);
    expect(await statusOf(reco.id)).toBe("FAILED");
    expect((await events(reco.id, "ROLLBACK_FAILED"))[0]!.message).toContain("incomplète");
  });

  it("liste de fichiers tronquée (PR d'annulation) : échec prudent", async () => {
    const { reco } = await seed();
    const gh = fakeGithub({ revert: { checks: "SUCCESS", filesTruncated: true } });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(gh.calls.mergePullRequest).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe("FAILED");
  });
});

describe("runRollbacks : marque d'intention (jamais de seconde PR d'annulation)", () => {
  const mark = { rollbackState: "PR_OPEN", rollbackAt: T0, rollbackPrNumber: null } as const;

  it("la marque est posée AVANT la création", async () => {
    const { reco } = await seed();
    const gh = fakeGithub();
    gh.calls.createRevertPullRequest.mockImplementationOnce(async () => {
      expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "PR_OPEN", rollbackAt: at(0), rollbackPrNumber: null });
      return { number: REVERT_PR, url: `https://github.com/acme/site/pull/${REVERT_PR}`, headSha: "revhead1" };
    });
    await r.runRollbacks({ now: at(0) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).toHaveBeenCalledTimes(1);
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackPrNumber: REVERT_PR });
  });

  it("arrêt entre la marque et la création : la PR ouverte existante est reprise, rien n'est recréé", async () => {
    const { reco } = await seed({ state: mark });
    const gh = fakeGithub({ found: [{ number: REVERT_PR, url: `https://github.com/acme/site/pull/${REVERT_PR}`, headRef: `revert-${ORIGINAL_PR}-abc`, headSha: "revhead1" }] });
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).not.toHaveBeenCalled();
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "PR_OPEN", rollbackPrNumber: REVERT_PR, rollbackPrUrl: expect.stringContaining("/pull/99") });
    expect(await events(reco.id, "ROLLBACK_STARTED")).toHaveLength(1);

    // Rejeu : plus de recherche ni de création, pas de nouveau journal.
    gh.calls.findOpenPullRequestsByHeadPrefix.mockClear();
    await r.runRollbacks({ now: at(2) }, { github: gh.github });
    expect(gh.calls.findOpenPullRequestsByHeadPrefix).not.toHaveBeenCalled();
    expect(gh.calls.createRevertPullRequest).not.toHaveBeenCalled();
    expect(await events(reco.id, "ROLLBACK_STARTED")).toHaveLength(1);
  });

  it("marque sans PR trouvée : une seule création, puis rejeu sans doublon", async () => {
    const { reco } = await seed({ state: mark });
    const gh = fakeGithub({ found: [] });
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    await r.runRollbacks({ now: at(2) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).toHaveBeenCalledTimes(1);
    expect((await st.getRecState(reco.id))!.rollbackPrNumber).toBe(REVERT_PR);
  });

  it("recherche impossible : échec prudent (ROLLBACK_FAILED), jamais de seconde PR", async () => {
    const { site, reco } = await seed({ state: mark });
    const gh = fakeGithub({ found: new Error("GitHub indisponible") });
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe("FAILED");
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "FAILED", attentionReason: "ROLLBACK_FAILED" });
    expect((await events(reco.id, "ROLLBACK_FAILED"))[0]!.severity).toBe("CRITICAL");
    expect(await pausedAt(site.id)).not.toBeNull();
  });

  it("plusieurs PR ouvertes : échec prudent", async () => {
    const { reco } = await seed({ state: mark });
    const two = [1, 2].map((i) => ({ number: 90 + i, url: `u${i}`, headRef: `revert-${ORIGINAL_PR}-${i}`, headSha: "h" }));
    const gh = fakeGithub({ found: two });
    await r.runRollbacks({ now: at(1) }, { github: gh.github });
    expect(gh.calls.createRevertPullRequest).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe("FAILED");
  });
});
