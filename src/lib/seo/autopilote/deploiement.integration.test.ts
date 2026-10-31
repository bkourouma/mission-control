import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotGithub, WorkflowRunLive } from "./ports";

/** Suivi du déploiement contre une VRAIE base SQLite temporaire, avec un faux port GitHub (aucun appel réseau). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let d: typeof import("./deploiement");
let st: typeof import("./etat-reco");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-deploiement-"));
  const url = toUrl(join(dir, "deploiement.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  d = await import("./deploiement");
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

const MERGED_AT = new Date("2026-10-31T10:00:00.000Z");
const at = (minutes: number) => new Date(MERGED_AT.getTime() + minutes * 60_000);
const SHA = "mergecommit1";

const run = (over: Partial<WorkflowRunLive> = {}): WorkflowRunLive => ({
  id: 1,
  name: "Deploy",
  path: ".github/workflows/deploy.yml",
  status: "COMPLETED",
  conclusion: "SUCCESS",
  url: "https://github.com/acme/site/actions/runs/1",
  ...over,
});

function fakeGithub(runs: () => WorkflowRunLive[] | Error) {
  const listWorkflowRuns = vi.fn<AutopilotGithub["listWorkflowRuns"]>(async () => {
    const r = runs();
    if (r instanceof Error) throw r;
    return r;
  });
  const getDefaultBranch = vi.fn(async () => "master");
  const github = { listWorkflowRuns, getDefaultBranch } as unknown as AutopilotGithub;
  return { github, listWorkflowRuns, getDefaultBranch };
}

let n = 0;
async function seed(opts: { status?: string; state?: Record<string, unknown>; deployWorkflow?: string } = {}) {
  const site = await db.prisma.site.create({ data: { name: `s${++n}`, domain: `site${n}.exemple.com`, scopeValue: `site${n}.exemple.com` } });
  const project = await db.prisma.project.create({ data: { name: `P${n}` } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: `acme/site${n}`, siteId: site.id, defaultBranch: "main" } });
  if (opts.deployWorkflow) await db.prisma.autopilotSitePolicy.create({ data: { siteId: site.id, deployWorkflow: opts.deployWorkflow } });
  const reco = await db.prisma.seoRecommendation.create({
    data: { siteId: site.id, source: "AUDIT", fingerprint: `f${n}`, title: `Reco ${n}`, status: opts.status ?? "DEPLOYING", prNumber: 7, prUrl: "https://github.com/acme/site/pull/7" },
  });
  await st.patchRecState(reco.id, {
    mergedBy: "AUTOPILOT",
    mergedAt: MERGED_AT,
    mergeCommitSha: SHA,
    deployState: null,
    postDeployState: "PENDING",
    ...((opts.state ?? {}) as object),
  });
  return { site, reco };
}

const events = async (recommendationId: string, type?: string) =>
  db.prisma.autopilotEvent.findMany({ where: { recommendationId, ...(type ? { type } : {}) }, orderBy: { createdAt: "asc" } });
const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;

describe("runDeployWatch : parcours nominal", () => {
  it("DEPLOYING, WAITING, RUNNING puis SUCCEEDED, sans bruit répété", async () => {
    const { reco } = await seed();
    let runs: WorkflowRunLive[] = [];
    const gh = fakeGithub(() => runs);

    const r1 = await d.runDeployWatch({ now: at(1) }, { github: gh.github });
    expect(r1).toMatchObject({ processed: 1, errors: [] });
    expect(gh.listWorkflowRuns).toHaveBeenCalledWith("acme/site" + n, { sha: SHA, branch: "main" });
    expect(gh.getDefaultBranch).not.toHaveBeenCalled();
    let state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ deployState: "WAITING", deployStartedAt: at(1), deployFinishedAt: null });
    expect((await events(reco.id, "DEPLOY_WATCH_STARTED")).length).toBe(1);

    // Rejeu sans changement : rien n'est écrit ni journalisé.
    const before = state!.updatedAt;
    const r2 = await d.runDeployWatch({ now: at(2) }, { github: gh.github });
    expect(r2.processed).toBe(0);
    expect((await st.getRecState(reco.id))!.updatedAt).toEqual(before);
    expect((await events(reco.id)).length).toBe(1);

    runs = [run({ status: "IN_PROGRESS", conclusion: null, url: "https://run/2" })];
    await d.runDeployWatch({ now: at(3) }, { github: gh.github });
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ deployState: "RUNNING", deployRunUrl: "https://run/2" });

    runs = [run({ url: "https://run/3" })];
    await d.runDeployWatch({ now: at(5) }, { github: gh.github });
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ deployState: "SUCCEEDED", deployFinishedAt: at(5), deployRunUrl: "https://run/3", attentionReason: null });
    expect((await events(reco.id, "DEPLOY_OK")).length).toBe(1);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // État final : plus consulté.
    gh.listWorkflowRuns.mockClear();
    const r3 = await d.runDeployWatch({ now: at(6) }, { github: gh.github });
    expect(r3.processed).toBe(0);
    expect(gh.listWorkflowRuns).not.toHaveBeenCalled();
    expect((await events(reco.id, "DEPLOY_OK")).length).toBe(1);
  });

  it("sans branche connue, la lit sur GitHub", async () => {
    const { site, reco } = await seed();
    await db.prisma.projectRepo.updateMany({ where: { siteId: site.id }, data: { defaultBranch: null } });
    const gh = fakeGithub(() => []);
    await d.runDeployWatch({ now: at(1) }, { github: gh.github });
    expect(gh.getDefaultBranch).toHaveBeenCalledTimes(1);
    expect(gh.listWorkflowRuns.mock.calls[0]![1]).toEqual({ sha: SHA, branch: "master" });
    expect((await st.getRecState(reco.id))!.deployState).toBe("WAITING");
  });

  it("ne retient que le workflow de déploiement du site, par nom ou fichier", async () => {
    const { reco } = await seed({ deployWorkflow: "deploy.yml" });
    const runs = [run({ id: 1, name: "CI", path: ".github/workflows/ci.yml", conclusion: "FAILURE" }), run({ id: 2, status: "IN_PROGRESS", conclusion: null })];
    const gh = fakeGithub(() => runs);
    await d.runDeployWatch({ now: at(2) }, { github: gh.github });
    expect((await st.getRecState(reco.id))!.deployState).toBe("RUNNING");
  });
});

describe("runDeployWatch : échec, délai, sans workflow", () => {
  it("FAILED : attention et journal une seule fois, rejouable", async () => {
    const { reco } = await seed();
    const gh = fakeGithub(() => [run({ conclusion: "FAILURE", url: "https://run/ko" })]);
    await d.runDeployWatch({ now: at(4) }, { github: gh.github });
    const state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ deployState: "FAILED", deployRunUrl: "https://run/ko", deployFinishedAt: at(4), attentionReason: "DEPLOY_FAILED" });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    const failed = await events(reco.id, "DEPLOY_FAILED");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ severity: "WARNING", siteId: expect.any(String) });
    expect(await events(reco.id, "ATTENTION_RAISED")).toHaveLength(1);

    gh.listWorkflowRuns.mockClear();
    await d.runDeployWatch({ now: at(6) }, { github: gh.github });
    expect(gh.listWorkflowRuns).not.toHaveBeenCalled();
    expect(await events(reco.id, "DEPLOY_FAILED")).toHaveLength(1);
    expect(await events(reco.id, "ATTENTION_RAISED")).toHaveLength(1);
  });

  it("TIMEOUT : attention, aucun retour arrière ; réévalué : SUCCEEDED lève l'attention", async () => {
    const { reco } = await seed();
    let runs = [run({ status: "IN_PROGRESS", conclusion: null })];
    const gh = fakeGithub(() => runs);
    await d.runDeployWatch({ now: at(31) }, { github: gh.github });
    let state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ deployState: "TIMEOUT", attentionReason: "DEPLOY_TIMEOUT", rollbackState: null, deployFinishedAt: null });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect(await events(reco.id, "DEPLOY_TIMEOUT")).toHaveLength(1);
    expect(await events(reco.id, "ATTENTION_RAISED")).toHaveLength(1);

    // Toujours trop long : pas de nouveau bruit.
    await d.runDeployWatch({ now: at(40) }, { github: gh.github });
    expect(await events(reco.id, "DEPLOY_TIMEOUT")).toHaveLength(1);

    runs = [run({ url: "https://run/ok" })];
    await d.runDeployWatch({ now: at(50) }, { github: gh.github });
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ deployState: "SUCCEEDED", attentionReason: null, deployFinishedAt: at(50) });
    expect(await events(reco.id, "DEPLOY_OK")).toHaveLength(1);
  });

  it("NO_WORKFLOW : noté une fois, pas d'échec ; un workflow qui apparaît plus tard est pris en compte", async () => {
    const { reco } = await seed();
    let runs: WorkflowRunLive[] = [];
    const gh = fakeGithub(() => runs);
    await d.runDeployWatch({ now: at(6) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "NO_WORKFLOW", attentionReason: null, deployFinishedAt: null });
    const started = await events(reco.id, "DEPLOY_WATCH_STARTED");
    expect(started).toHaveLength(2); // début du suivi + note « aucun workflow »
    await d.runDeployWatch({ now: at(8) }, { github: gh.github });
    expect(await events(reco.id)).toHaveLength(2);

    runs = [run()];
    await d.runDeployWatch({ now: at(9) }, { github: gh.github });
    expect((await st.getRecState(reco.id))!.deployState).toBe("SUCCEEDED");
  });

  it("une erreur GitHub est notée, rien ne change, le cycle suivant réessaie", async () => {
    const { reco } = await seed();
    let result: WorkflowRunLive[] | Error = new Error("GitHub indisponible (token ghp_abcdefghijklmnopqrstuvwxyz0123456789)");
    const gh = fakeGithub(() => result);
    const r1 = await d.runDeployWatch({ now: at(2) }, { github: gh.github });
    expect(r1.processed).toBe(0);
    expect(r1.errors).toHaveLength(1);
    expect(r1.errors[0]).toContain("GitHub indisponible");
    expect(r1.errors[0]).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: null, deployStartedAt: null });
    expect(await events(reco.id)).toHaveLength(0);

    result = [run()];
    const r2 = await d.runDeployWatch({ now: at(3) }, { github: gh.github });
    expect(r2.errors).toEqual([]);
    expect((await st.getRecState(reco.id))!.deployState).toBe("SUCCEEDED");
  });
});

describe("runDeployWatch : fusions non surveillées et réconciliation", () => {
  it("une fusion à la main (mergedBy USER ou statut MERGED sans intention) n'est jamais surveillée", async () => {
    const a = await seed({ state: { mergedBy: "USER" } });
    const b = await seed({ status: "MERGED", state: { mergedBy: null, mergedAt: null, mergeCommitSha: SHA } });
    const gh = fakeGithub(() => [run({ conclusion: "FAILURE" })]);
    const r = await d.runDeployWatch({ now: at(4) }, { github: gh.github });
    expect(r).toMatchObject({ processed: 0, errors: [] });
    expect(gh.listWorkflowRuns).not.toHaveBeenCalled();
    expect(await statusOf(a.reco.id)).toBe("DEPLOYING");
    expect(await statusOf(b.reco.id)).toBe("MERGED");
    expect((await st.getRecState(a.reco.id))!.deployState).toBeNull();
  });

  it("MERGED avec intention de fusion de l'autopilote et commit connu : amenée à DEPLOYING, puis suivie", async () => {
    const { reco } = await seed({ status: "MERGED", state: { postDeployState: null } });
    const gh = fakeGithub(() => [run({ status: "QUEUED", conclusion: null })]);
    const r = await d.runDeployWatch({ now: at(1) }, { github: gh.github });
    expect(r.processed).toBe(1);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "RUNNING", postDeployState: "PENDING" });
  });

  it("MERGED sans commit de fusion connu : laissée telle quelle", async () => {
    const { reco } = await seed({ status: "MERGED", state: { mergeCommitSha: null } });
    const gh = fakeGithub(() => []);
    await d.runDeployWatch({ now: at(1) }, { github: gh.github });
    expect(await statusOf(reco.id)).toBe("MERGED");
  });

  it("ne touche pas une recommandation dont le retour arrière est en cours", async () => {
    const { reco } = await seed({ state: { deployState: "TIMEOUT", rollbackState: "PR_OPEN" } });
    const gh = fakeGithub(() => [run()]);
    await d.runDeployWatch({ now: at(60) }, { github: gh.github });
    expect(gh.listWorkflowRuns).not.toHaveBeenCalled();
    expect((await st.getRecState(reco.id))!.deployState).toBe("TIMEOUT");
  });
});

describe("runDeployWatch : workflows sans lien avec le déploiement et chaînes", () => {
  const ci = (over: Partial<WorkflowRunLive> = {}) => run({ id: 10, name: "CI", path: ".github/workflows/ci.yml", ...over });

  it("l'échec d'une CI non reconnue comme déploiement ne déclenche jamais d'échec ni d'attention", async () => {
    const { reco } = await seed();
    let runs: WorkflowRunLive[] = [ci({ conclusion: "FAILURE" })];
    const gh = fakeGithub(() => runs);
    await d.runDeployWatch({ now: at(2) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "WAITING", attentionReason: null, deployFinishedAt: at(2) }); // marque « amont terminé »
    await d.runDeployWatch({ now: at(6) }, { github: gh.github });
    expect((await st.getRecState(reco.id))!.deployState).toBe("WAITING");
    await d.runDeployWatch({ now: at(8) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "NO_WORKFLOW", attentionReason: null });
    expect(await events(reco.id, "DEPLOY_FAILED")).toHaveLength(0);

    // Le déploiement chaîné finit par apparaître : pris en compte, la marque est remplacée par la fin réelle.
    runs = [ci({ conclusion: "FAILURE" }), run({ id: 20, status: "IN_PROGRESS", conclusion: null })];
    await d.runDeployWatch({ now: at(9) }, { github: gh.github });
    expect((await st.getRecState(reco.id))!.deployState).toBe("RUNNING");
    runs = [ci({ conclusion: "FAILURE" }), run({ id: 20 })];
    await d.runDeployWatch({ now: at(12) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "SUCCEEDED", deployFinishedAt: at(12) });
  });

  it("une CI en cours qui peut enchaîner le déploiement : RUNNING sans conclure NO_WORKFLOW", async () => {
    const { reco } = await seed();
    const gh = fakeGithub(() => [ci({ status: "IN_PROGRESS", conclusion: null, url: "https://run/ci" })]);
    await d.runDeployWatch({ now: at(12) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "RUNNING", deployRunUrl: "https://run/ci" });
  });

  it("une exécution annulée n'est pas un échec : elle attend, puis TIMEOUT sans retour arrière", async () => {
    const { reco } = await seed();
    const gh = fakeGithub(() => [run({ id: 3, conclusion: "CANCELLED" })]);
    await d.runDeployWatch({ now: at(3) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "RUNNING", attentionReason: null });
    await d.runDeployWatch({ now: at(35) }, { github: gh.github });
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "TIMEOUT", attentionReason: "DEPLOY_TIMEOUT", rollbackState: null });
  });
});
