import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GithubIndisponible } from "../superviseur/github";
import type { AutopilotGithub } from "./ports";
import type { PullRequestLive, SiteBaselineSnapshot } from "./types";

vi.mock("./chemins-proteges", () => ({ findProtectedPathViolations: vi.fn(), matchesGlob: vi.fn() }));
vi.mock("./controle-en-ligne", () => ({ captureSiteSnapshot: vi.fn(), pathsToCheck: vi.fn(), siteOrigin: (domain: string) => `https://${domain}` }));

/** Étape de fusion contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma) et un faux port GitHub : aucun réseau. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let f: typeof import("./fusion");
let e: typeof import("./etat-reco");
let p: typeof import("./politique");
let cp: typeof import("./chemins-proteges");
let ce: typeof import("./controle-en-ligne");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-fusion-"));
  writeFileSync(join(dir, "fusion.db"), "");
  const url = toUrl(join(dir, "fusion.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  f = await import("./fusion");
  e = await import("./etat-reco");
  p = await import("./politique");
  cp = await import("./chemins-proteges");
  ce = await import("./controle-en-ligne");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-10-31T15:30:00.000Z");
const SHA = "a".repeat(40);
const MERGE_SHA = "9".repeat(40);
const ENV = { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "true", GITHUB_MERGE_TOKEN: "jeton-de-fusion-de-test" } as unknown as NodeJS.ProcessEnv;
const ENV_NO_TOKEN = { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "true" } as unknown as NodeJS.ProcessEnv;

const BASELINE: SiteBaselineSnapshot = {
  takenAt: NOW.toISOString(),
  pages: [{ url: "/", status: 200, title: "Accueil", h1: "Bienvenue", noindex: false, canonical: null, error: null }],
  sitemap: { status: 200, urlCount: 10 },
  robots: { status: 200, disallowAll: false },
};

const liveOk = (over: Partial<PullRequestLive> = {}): PullRequestLive => ({
  number: 7,
  state: "OPEN",
  draft: false,
  headSha: SHA,
  baseRef: "master",
  mergeable: true,
  checks: "SUCCESS",
  changesRequested: false,
  headRef: "claude/seo-7",
  headRepoFullName: "acme/exemple",
  files: ["src/app/page.tsx"],
  specialFiles: [],
  ...over,
});

function makePort(prs: Record<number, PullRequestLive | null> = {}) {
  const fns = {
    getPullRequest: vi.fn(async (_repo: string, n: number) => (n in prs ? prs[n] : liveOk({ number: n, headRepoFullName: _repo }))),
    mergePullRequest: vi.fn(async (): Promise<Awaited<ReturnType<AutopilotGithub["mergePullRequest"]>>> => ({ merged: true, commitSha: MERGE_SHA, message: "ok" })),
    getMergeInfo: vi.fn(async (): Promise<Awaited<ReturnType<AutopilotGithub["getMergeInfo"]>>> => ({ merged: false, commitSha: null, mergedAt: null })),
    listWorkflowRuns: vi.fn(async () => []),
    getDefaultBranchHealth: vi.fn(async () => ({ healthy: true, detail: "Les derniers workflows sont sans échec." })),
    createRevertPullRequest: vi.fn(),
    closePullRequest: vi.fn(),
    createFilePullRequest: vi.fn(),
    getDefaultBranch: vi.fn(async () => "master"),
    findOpenPullRequestsByHeadPrefix: vi.fn(async () => []),
  };
  return { fns, port: fns as unknown as AutopilotGithub };
}

beforeEach(async () => {
  await db.prisma.seoEvidence.deleteMany();
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.auditStructuredIssue.deleteMany();
  await db.prisma.auditIssue.deleteMany();
  await db.prisma.auditPage.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.autopilotRecState.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.autopilotSitePolicy.deleteMany();
  await db.prisma.autopilotPolicy.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
  vi.mocked(cp.findProtectedPathViolations).mockReset().mockImplementation((files) => files.map((x) => (typeof x === "string" ? x : x.path)).filter((x) => x.startsWith("prisma/")));
  vi.mocked(ce.pathsToCheck).mockReset().mockImplementation((_domain, keyPages) => [...keyPages]);
  vi.mocked(ce.captureSiteSnapshot).mockReset().mockResolvedValue(BASELINE);
});

let n = 0;
async function mkSite(domain = "exemple.com", repo: string | null = "acme/exemple") {
  const site = await db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
  if (repo) {
    const project = await db.prisma.project.create({ data: { name: `P ${repo}` } });
    await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: repo, siteId: site.id } });
  }
  return site;
}

/** Recommandation CODE prête à fusionner, vérifiée OK pour SHA ; `extra` ajuste la recommandation, `state` son état automatique. */
async function mkReco(siteId: string, prNumber: number, extra: Record<string, unknown> = {}, state: Record<string, unknown> | null = {}) {
  n += 1;
  const reco = await db.prisma.seoRecommendation.create({
    data: {
      siteId,
      source: "AUDIT",
      fingerprint: `fp${n}`,
      title: `Reco ${n}`,
      kind: "CODE",
      status: "READY_TO_MERGE",
      prNumber,
      prUrl: `https://github.com/acme/exemple/pull/${prNumber}`,
      prState: "OPEN",
      createdAt: new Date(NOW.getTime() - (100 - n) * 60_000),
      ...extra,
    },
  });
  if (state) await e.patchRecState(reco.id, { verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: SHA, ...state });
  return reco;
}

const run = (deps: Parameters<typeof f.runAutoMerge>[1]) => f.runAutoMerge({ now: NOW }, { env: ENV, ...deps });
const reload = (id: string) => db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } });
const events = (type?: string) => db.prisma.autopilotEvent.findMany({ where: type ? { type } : {}, orderBy: { createdAt: "asc" } });

describe("parcours nominal", () => {
  it.each(["AUTOPILOT", "USER"])("bloque une preuve source périmée avant fusion, approbation %s", async (approvedBy) => {
    const site = await mkSite();
    const old = new Date(NOW.getTime() - 8 * 86_400_000);
    const audit = await db.prisma.siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "MANUAL", finishedAt: old } });
    const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://exemple.com/", statusCode: 200 } });
    await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" } });
    const reco = await mkReco(site.id, 7, { sourceRef: "title-missing" }, { approvedBy });
    const { ensureRecommendationEvidence } = await import("../operations/preuves");
    await ensureRecommendationEvidence(reco.id, old);
    const { fns, port } = makePort();
    const blocked = await run({ github: port });
    expect(blocked.processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED")).some(event => event.message.includes("preuves source"))).toBe(true);
    // Une mesure réellement actualisée ouvre la porte sans contourner CI, SHA ni vérificateur.
    await db.prisma.siteAudit.update({ where: { id: audit.id }, data: { finishedAt: NOW } });
    expect((await run({ github: port })).processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledWith("acme/exemple", 7, { sha: SHA, method: "squash" });
  });

  it("fusionne en trois temps : instantané, intention AVANT GitHub, confirmation, DEPLOYING", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort();
    let intentSeen: { mergedBy: string | null; commit: string | null } | null = null;
    fns.mergePullRequest.mockImplementationOnce(async () => {
      const st = await e.getRecState(reco.id);
      intentSeen = { mergedBy: st?.mergedBy ?? null, commit: st?.mergeCommitSha ?? null };
      return { merged: true, commitSha: MERGE_SHA, message: "ok" };
    });

    const out = await run({ github: port });

    expect(out.errors).toEqual([]);
    expect(out.processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledWith("acme/exemple", 7, { sha: SHA, method: "squash" });
    expect(intentSeen).toEqual({ mergedBy: "AUTOPILOT", commit: null });
    expect(ce.captureSiteSnapshot).toHaveBeenCalledWith("https://exemple.com", ["/"], expect.objectContaining({ now: NOW }));
    const st = await e.getRecState(reco.id);
    expect(st).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: MERGE_SHA, deployState: "WAITING", deployStartedAt: null, postDeployState: "PENDING", attentionReason: null });
    expect(st?.baselineSnapshot).toEqual(BASELINE);
    expect((await reload(reco.id)).status).toBe("DEPLOYING");
    expect((await reload(reco.id)).prState).toBe("MERGED");
    const merged = await events("MERGED");
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ siteId: site.id, recommendationId: reco.id, actor: "AUTOPILOT", prUrl: "https://github.com/acme/exemple/pull/7" });
  });

  it("rejouable : un second passage ne fusionne jamais deux fois la même pull request", async () => {
    const site = await mkSite();
    await mkReco(site.id, 7);
    const { fns, port } = makePort();
    await run({ github: port });
    const second = await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(second.processed).toBe(0);
    expect(await events("MERGED")).toHaveLength(1);
  });

  it("un site sans dépôt relié et une recommandation non CODE sont ignorés", async () => {
    const noRepo = await mkSite("sans-depot.com", null);
    await mkReco(noRepo.id, 3);
    const site = await mkSite();
    await mkReco(site.id, 4, { kind: "WORDPRESS_DRAFT" });
    const { fns, port } = makePort();
    const out = await run({ github: port });
    expect(fns.getPullRequest).not.toHaveBeenCalled();
    expect(out).toMatchObject({ processed: 0, errors: [] });
  });
});

describe("refus de GitHub", () => {
  it("commit de tête modifié (STALE_SHA) : intention annulée, journal, aucune attention", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort();
    fns.mergePullRequest.mockResolvedValueOnce({ merged: false, commitSha: null, message: "Head branch was modified", reason: "STALE_SHA" });
    const out = await run({ github: port });
    expect(out.processed).toBe(0);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergedAt: null, mergeCommitSha: null, attentionReason: null });
    expect((await reload(reco.id)).status).toBe("READY_TO_MERGE");
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].message).toMatch(/a changé depuis la vérification/);
    expect(await events("ATTENTION_RAISED")).toHaveLength(0);
  });

  it("conflit : intention annulée, attention MERGE_CONFLICT, la recommandation redescend à PR_OPEN", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort();
    fns.mergePullRequest.mockResolvedValueOnce({ merged: false, commitSha: null, message: "Pull Request is not mergeable", reason: "CONFLICT" });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, attentionReason: "MERGE_CONFLICT" });
    expect((await reload(reco.id)).status).toBe("PR_OPEN");
    expect(await events("ATTENTION_RAISED")).toHaveLength(1);
  });

  it("refus (protection de branche…) : intention annulée, attention MERGE_REFUSED, message de GitHub journalisé", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort();
    fns.mergePullRequest.mockResolvedValueOnce({ merged: false, commitSha: null, message: "Base branch policy prevents the merge", reason: "REFUSED" });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, attentionReason: "MERGE_REFUSED" });
    expect((await reload(reco.id)).status).toBe("READY_TO_MERGE");
    expect((await events("MERGE_BLOCKED"))[0].message).toContain("Base branch policy prevents the merge");
    // Aucune nouvelle tentative tant que l'attention n'est pas levée par une personne.
    await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(await events("ATTENTION_RAISED")).toHaveLength(1);
  });
});

describe("intention restée sans confirmation", () => {
  it("réponse perdue (GithubIndisponible) : l'intention est conservée ; au passage suivant, la pull request fusionnée est confirmée", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort();
    fns.mergePullRequest.mockRejectedValueOnce(new GithubIndisponible("GitHub injoignable"));
    const first = await run({ github: port });
    expect(first.errors.join(" ")).toMatch(/incertain/);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: null });
    expect((await reload(reco.id)).status).toBe("READY_TO_MERGE");

    fns.getMergeInfo.mockResolvedValueOnce({ merged: true, commitSha: MERGE_SHA, mergedAt: NOW });
    const second = await run({ github: port });
    expect(second.errors).toEqual([]);
    expect(second.processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: MERGE_SHA, deployState: "WAITING" });
    expect((await reload(reco.id)).status).toBe("DEPLOYING");
    expect(await events("MERGED")).toHaveLength(1);
  });

  it("le suivi des pull requests l'a déjà passée à MERGED : la fusion reste celle de l'autopilote, repart de son statut réel", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, { status: "MERGED", prState: "MERGED" }, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort();
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: NOW });
    const out = await run({ github: port });
    expect(out.errors).toEqual([]);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: MERGE_SHA, deployState: "WAITING", postDeployState: "PENDING" });
    expect((await reload(reco.id)).status).toBe("DEPLOYING");
    // Rejouable : plus rien à faire au passage suivant.
    await run({ github: port });
    expect(fns.getMergeInfo).toHaveBeenCalledTimes(1);
  });

  it("pull request toujours ouverte : l'intention est annulée, la fusion est réévaluée normalement (ici bloquée par les contrôles)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: new Date(NOW.getTime() - 120_000), mergeCommitSha: null });
    const { fns, port } = makePort({ 7: liveOk({ checks: "PENDING" }) });
    const out = await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergedAt: null, mergeCommitSha: null });
    expect(out.notes.join(" ")).toMatch(/Intention de fusion annulée/);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await reload(reco.id)).status).toBe("READY_TO_MERGE");
  });

  it("pull request fermée sans fusion : l'intention est annulée", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort({ 7: liveOk({ state: "CLOSED" }) });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
  });

  it("une intention non confirmée n'est jamais retentée tant que l'état réel n'est pas connu (GitHub injoignable)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort();
    fns.getMergeInfo.mockRejectedValue(new GithubIndisponible("GitHub injoignable"));
    const out = await run({ github: port });
    expect(out.errors.join(" ")).toMatch(/Réconciliation/);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT" });
  });
});

describe("une fusion à la fois", () => {
  it("une seule fusion par dépôt et par cycle, la plus ancienne d'abord ; la suivante attend la mise en ligne sans bruit", async () => {
    const site = await mkSite();
    const older = await mkReco(site.id, 7);
    const newer = await mkReco(site.id, 8);
    const { fns, port } = makePort({ 7: liveOk({ number: 7 }), 8: liveOk({ number: 8 }) });
    const first = await run({ github: port });
    expect(first.processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(fns.mergePullRequest.mock.calls[0]).toEqual(["acme/exemple", 7, { sha: SHA, method: "squash" }]);
    expect((await reload(older.id)).status).toBe("DEPLOYING");
    expect((await reload(newer.id)).status).toBe("READY_TO_MERGE");
    expect(await events("MERGE_BLOCKED")).toHaveLength(0);

    // Cycle suivant : la première n'est pas encore en ligne et contrôlée.
    await run({ github: port });
    await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ rule: "MERGE_IN_FLIGHT", severity: "INFO", siteId: site.id });
    expect(await e.getRecState(newer.id)).toMatchObject({ attentionReason: null });
  });

  it("dépôts distincts : une fusion chacun dans le même cycle", async () => {
    const a = await mkSite("a.com", "acme/a");
    const b = await mkSite("b.com", "acme/b");
    await mkReco(a.id, 1);
    await mkReco(b.id, 2);
    const { fns, port } = makePort();
    const out = await run({ github: port });
    expect(out.processed).toBe(2);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(2);
  });

  it("plafond du jour : aucune fusion, une seule ligne de journal par jour, site et règle", async () => {
    const site = await mkSite();
    await p.saveSiteOverride(site.id, { maxMergesPerDay: 1 }, "USER");
    const done = await mkReco(site.id, 1, { status: "DONE" }, null);
    await e.patchRecState(done.id, { mergedBy: "AUTOPILOT", mergedAt: new Date("2026-10-31T08:00:00.000Z"), mergeCommitSha: "1".repeat(40), deployState: "SUCCEEDED" });
    const waiting = await mkReco(site.id, 2);
    const { fns, port } = makePort();
    await run({ github: port });
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].rule).toBe("CAP_MERGES_PER_DAY");
    expect(await e.getRecState(waiting.id)).toMatchObject({ attentionReason: null });
    // Le lendemain, le plafond se renouvelle.
    const tomorrow = new Date("2026-11-01T09:00:00.000Z");
    await f.runAutoMerge({ now: tomorrow }, { env: ENV, github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
  });

  it("déploiement précédent malsain (branche par défaut) : aucune fusion, le détail est journalisé", async () => {
    const site = await mkSite();
    await mkReco(site.id, 7);
    const { fns, port } = makePort();
    fns.getDefaultBranchHealth.mockResolvedValue({ healthy: false, detail: "Le dernier passage du workflow « Déploiement » est en échec." });
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].rule).toBe("DEPLOY_UNHEALTHY");
    expect(blocked[0].message).toContain("« Déploiement »");
  });

  it("retour arrière en cours sur le site : aucune fusion (DEPLOY_UNHEALTHY)", async () => {
    const site = await mkSite();
    const rolled = await mkReco(site.id, 1, { status: "DEPLOYING" }, null);
    await e.patchRecState(rolled.id, { rollbackState: "PR_OPEN" });
    await mkReco(site.id, 2);
    const { fns, port } = makePort();
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toEqual(["DEPLOY_UNHEALTHY"]);
  });
});

describe("politique, pause et jeton", () => {
  it("site suspendu : SITE_PAUSED, GitHub n'est pas appelé", async () => {
    const site = await mkSite();
    await p.pauseSite(site.id, "retour arrière du 30/10", NOW);
    await mkReco(site.id, 7);
    const { fns, port } = makePort();
    await run({ github: port });
    expect(fns.getPullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toEqual(["SITE_PAUSED"]);
  });

  it("autopilote désactivé sur le site, fusions coupées globalement : aucune fusion", async () => {
    const site = await mkSite();
    await mkReco(site.id, 7);
    await p.saveSiteOverride(site.id, { enabled: false }, "USER");
    const { fns, port } = makePort();
    await run({ github: port });
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toEqual(["SITE_DISABLED"]);
    await p.saveSiteOverride(site.id, { enabled: null }, "USER");
    await p.saveGlobalPolicy({ mergeEnabled: false }, "USER");
    await db.prisma.autopilotEvent.deleteMany();
    await run({ github: port });
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toEqual(["MERGE_DISABLED"]);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
  });

  it("variables d'environnement : cycle coupé ou fusions coupées => étape sautée, rien n'est lu ni écrit", async () => {
    const site = await mkSite();
    await mkReco(site.id, 7);
    const { fns, port } = makePort();
    const off = await f.runAutoMerge({ now: NOW }, { env: { GITHUB_MERGE_TOKEN: "x" } as unknown as NodeJS.ProcessEnv, github: port });
    expect(off.skipped).toBe("KILL_SWITCH");
    const noMerge = await f.runAutoMerge({ now: NOW }, { env: { ...ENV, MC_SEO_AUTONOMY_MERGE_ENABLED: "false" } as unknown as NodeJS.ProcessEnv, github: port });
    expect(noMerge.skipped).toBe("MERGE_DISABLED");
    expect(fns.getPullRequest).not.toHaveBeenCalled();
    expect(await events()).toHaveLength(0);
  });

  it("jeton de fusion absent : aucun appel GitHub, attention MERGE_TOKEN_MISSING une seule fois ; le jeton revenu, l'attention est levée et la fusion a lieu", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort();
    const first = await run({ github: port, env: ENV_NO_TOKEN });
    expect(first.skipped).toBe("MERGE_TOKEN_MISSING");
    await run({ github: port, env: ENV_NO_TOKEN });
    expect(Object.values(fns).every((fn) => fn.mock.calls.length === 0)).toBe(true);
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "MERGE_TOKEN_MISSING" });
    expect(await events("ATTENTION_RAISED")).toHaveLength(1);

    const back = await run({ github: port });
    expect(back.errors).toEqual([]);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: null, mergedBy: "AUTOPILOT" });
    expect(await events("ATTENTION_CLEARED")).toHaveLength(1);
  });

  it("jeton absent mais recommandation non vérifiée : pas d'attention (rien ne l'appelle)", async () => {
    const site = await mkSite();
    await mkReco(site.id, 7, {}, { verifyState: "RUNNING", verifyVerdict: null });
    const { port } = makePort();
    await run({ github: port, env: ENV_NO_TOKEN });
    expect(await events("ATTENTION_RAISED")).toHaveLength(0);
  });
});

describe("blocages liés à la pull request", () => {
  it("attente ordinaire (contrôles en cours, mergeable inconnu, verdict absent) : une ligne de journal par règle, aucune attention", async () => {
    const site = await mkSite();
    const a = await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ checks: "PENDING" }) });
    await run({ github: port });
    await run({ github: port });
    fns.getPullRequest.mockResolvedValue(liveOk({ mergeable: null }));
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule).sort()).toEqual(["CI_NOT_GREEN", "NOT_MERGEABLE"]);
    expect(await e.getRecState(a.id)).toMatchObject({ attentionReason: null });
    expect(await events("ATTENTION_RAISED")).toHaveLength(0);
    // Nouveau commit : le verdict n'est plus utilisable, la vérification devra être refaite.
    fns.getPullRequest.mockResolvedValue(liveOk({ headSha: "b".repeat(40) }));
    await run({ github: port });
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toContain("VERIFIER_REQUIRED");
    expect(await e.getRecState(a.id)).toMatchObject({ attentionReason: null });
  });

  it("contrôles en échec : attention CI_FAILING une fois ; levée quand les contrôles redeviennent verts, puis fusion", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ checks: "FAILURE" }) });
    await run({ github: port });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "CI_FAILING" });
    expect(await events("ATTENTION_RAISED")).toHaveLength(1);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();

    fns.getPullRequest.mockResolvedValue(liveOk());
    await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(await events("ATTENTION_CLEARED")).toHaveLength(1);
  });

  it("verdict REFUS pour ce commit : attention VERIFIER_REFUSED, aucune fusion", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { verifyVerdict: "REFUS" });
    const { fns, port } = makePort();
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "VERIFIER_REFUSED" });
  });

  it("chemin protégé : attention PROTECTED_PATH, aucune fusion", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ files: ["src/a.ts", "prisma/schema.prisma"] }) });
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "PROTECTED_PATH" });
    expect(vi.mocked(cp.findProtectedPathViolations)).toHaveBeenCalledWith(["src/a.ts", "prisma/schema.prisma"], expect.any(Array));
  });

  it("lien symbolique ou sous-module dans la PR : attention PROTECTED_PATH, aucune fusion", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ specialFiles: ["public/lien"] }) });
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "PROTECTED_PATH" });
  });

  it("contrôle des chemins protégés indéterminé (non implémenté ou en erreur) : jamais de fusion dans le doute", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { NonImplemente } = await import("./erreurs");
    vi.mocked(cp.findProtectedPathViolations).mockImplementation(() => {
      throw new NonImplemente("findProtectedPathViolations");
    });
    const { fns, port } = makePort();
    const out = await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(out.errors.join(" ")).toMatch(/chemins protégés impossible/);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null });
  });

  it("instantané du site impossible : pas de fusion, pas d'intention", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    vi.mocked(ce.captureSiteSnapshot).mockRejectedValue(new Error("site injoignable"));
    const { fns, port } = makePort();
    const out = await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(out.errors.join(" ")).toMatch(/instantané du site impossible/);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergedAt: null, baselineSnapshot: null });
  });

  it("pull request introuvable ou GitHub en panne : erreur notée, les autres dépôts continuent", async () => {
    const a = await mkSite("a.com", "acme/a");
    const b = await mkSite("b.com", "acme/b");
    await mkReco(a.id, 1);
    await mkReco(b.id, 2);
    const { fns, port } = makePort();
    fns.getPullRequest.mockImplementation(async (_repo: string, num: number) => {
      if (num === 1) throw new GithubIndisponible("GitHub injoignable");
      return liveOk({ number: num, headRepoFullName: _repo });
    });
    const out = await run({ github: port });
    expect(out.errors).toHaveLength(1);
    expect(out.processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
  });
});

describe("fusion manuelle", () => {
  it("une fusion faite par l'utilisateur n'est jamais touchée (ni candidate, ni réconciliée)", async () => {
    const site = await mkSite();
    const ready = await mkReco(site.id, 7, {}, { mergedBy: "USER", mergedAt: NOW });
    const merged = await mkReco(site.id, 8, { status: "MERGED", prState: "MERGED" }, { mergedBy: "USER", mergedAt: NOW });
    const { fns, port } = makePort();
    const out = await run({ github: port });
    expect(fns.getPullRequest).not.toHaveBeenCalled();
    expect(fns.getMergeInfo).not.toHaveBeenCalled();
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(out).toMatchObject({ processed: 0, errors: [] });
    expect((await reload(ready.id)).status).toBe("READY_TO_MERGE");
    expect((await reload(merged.id)).status).toBe("MERGED");
    expect(await e.getRecState(merged.id)).toMatchObject({ mergedBy: "USER", deployState: null });
  });

  it("sans aucun état automatique, une recommandation prête n'est pas fusionnée (verdict requis)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, null);
    const { fns, port } = makePort();
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await events("MERGE_BLOCKED")).toHaveLength(1);
    expect(await e.getRecState(reco.id)).toBeNull();
  });
});

describe("intention restée et autre recommandation du même dépôt", () => {
  const stuckAndReady = async () => {
    const site = await mkSite();
    const stuck = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: new Date(NOW.getTime() - 120_000), mergeCommitSha: null });
    const ready = await mkReco(site.id, 8);
    return { site, stuck, ready };
  };

  it("une intention non confirmée (fusion peut-être partie) bloque toute autre fusion du dépôt : MERGE_IN_FLIGHT journalisé une fois par jour", async () => {
    const { site, stuck, ready } = await stuckAndReady();
    expect(await e.hasMergeInFlight(site.id, NOW)).toBe(true);
    const { fns, port } = makePort();
    fns.getMergeInfo.mockRejectedValue(new GithubIndisponible("GitHub injoignable"));
    const out = await run({ github: port });
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await reload(ready.id)).status).toBe("READY_TO_MERGE");
    expect(await e.getRecState(ready.id)).toMatchObject({ mergedBy: null, attentionReason: null });
    expect(await e.getRecState(stuck.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: null });
    expect(out.errors.join(" ")).toMatch(/Réconciliation/);
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ rule: "MERGE_IN_FLIGHT", recommendationId: ready.id });
  });

  it("intention confirmée par la réconciliation : la première suit son parcours (DEPLOYING), l'autre attend qu'elle soit terminée", async () => {
    const { stuck, ready } = await stuckAndReady();
    const { fns, port } = makePort();
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: NOW });
    await run({ github: port });
    expect((await reload(stuck.id)).status).toBe("DEPLOYING");
    expect((await reload(ready.id)).status).toBe("READY_TO_MERGE");
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toEqual(["MERGE_IN_FLIGHT"]);
    // Mise en ligne et contrôle terminés : la suivante peut partir.
    await db.prisma.seoRecommendation.update({ where: { id: stuck.id }, data: { status: "DONE" } });
    await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(fns.mergePullRequest.mock.calls[0]).toEqual(["acme/exemple", 8, { sha: SHA, method: "squash" }]);
  });

  it("intention annulée par la réconciliation (pull request non fusionnée) : l'autre n'est plus bloquée", async () => {
    const { stuck, ready } = await stuckAndReady();
    // La première reste en attente de ses contrôles : seule la deuxième peut partir.
    const { fns, port } = makePort({ 7: liveOk({ checks: "PENDING" }), 8: liveOk({ number: 8 }) });
    await run({ github: port });
    expect(await e.getRecState(stuck.id)).toMatchObject({ mergedBy: null, mergedAt: null });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect((fns.mergePullRequest.mock.calls[0] as unknown[])[1]).toBe(8);
    expect((await reload(ready.id)).status).toBe("DEPLOYING");
  });
});

describe("liste des fichiers et chemins protégés", () => {
  it("un fichier protégé renommé vers un chemin libre est vu : les anciens chemins sont transmis aplatis", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ files: ["src/a.ts", { path: "src/libre.ts", previousPath: "prisma/schema.prisma" }] }) });
    await run({ github: port });
    expect(vi.mocked(cp.findProtectedPathViolations)).toHaveBeenCalledWith(["src/a.ts", "src/libre.ts", "prisma/schema.prisma"], expect.any(Array));
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "PROTECTED_PATH" });
  });

  it("liste tronquée (plus de 3000 fichiers) : aucune fusion, blocage journalisé, contrôle des chemins non tenté", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ filesTruncated: true }) });
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(vi.mocked(cp.findProtectedPathViolations)).not.toHaveBeenCalled();
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ rule: "NOT_MERGEABLE", severity: "INFO" });
    expect(blocked[0].message).toMatch(/incomplète/);
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: null, mergedBy: null });
  });
});

describe("provenance de la pull request", () => {
  const blockedWith = async (live: Partial<PullRequestLive>, pattern: RegExp, repoOver: { defaultBranch?: string } = {}) => {
    const site = await mkSite();
    if (repoOver.defaultBranch) await db.prisma.projectRepo.updateMany({ data: { defaultBranch: repoOver.defaultBranch } });
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk(live) });
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ rule: "NOT_MERGEABLE" });
    expect(blocked[0].message).toMatch(pattern);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, attentionReason: null });
    return fns;
  };

  it("branche cible différente de la branche par défaut (lue sur GitHub)", async () => {
    await blockedWith({ baseRef: "develop" }, /branche par défaut \(master\)/);
  });
  it("branche par défaut enregistrée périmée (main) alors que GitHub dit develop : une pull request vers develop est fusionnée, l'écart est noté", async () => {
    const site = await mkSite();
    await db.prisma.projectRepo.updateMany({ data: { defaultBranch: "main" } });
    await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ baseRef: "develop" }) });
    fns.getDefaultBranch.mockResolvedValue("develop");
    const out = await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect(out.notes.join(" ")).toMatch(/« develop » sur GitHub alors que le dashboard a enregistré « main »/);
  });
  it("branche par défaut enregistrée périmée : une pull request vers l'ancienne branche (main) est bloquée", async () => {
    await blockedWith({ baseRef: "main" }, /branche par défaut \(master\)/, { defaultBranch: "main" });
  });
  it("tête venue d'un autre dépôt (fork)", async () => {
    await blockedWith({ headRepoFullName: "intrus/exemple" }, /fork/);
  });
  it("branche de tête hors « claude/ »", async () => {
    await blockedWith({ headRef: "feature/x" }, /claude\//);
  });
  it("même dépôt écrit avec une autre casse : accepté", async () => {
    const site = await mkSite();
    await mkReco(site.id, 7);
    const { fns, port } = makePort({ 7: liveOk({ headRepoFullName: "ACME/Exemple" }) });
    await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
  });
});

describe("page d'accueil avant la fusion", () => {
  const home = (status: number | null) => ({ ...BASELINE, pages: [{ ...BASELINE.pages[0], status }] });

  it("« / » pas en 200 dans l'instantané : aucune intention, aucune fusion, journal et note", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    vi.mocked(ce.captureSiteSnapshot).mockResolvedValue(home(503));
    const { fns, port } = makePort();
    const out = await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(out.errors.join(" ")).toMatch(/page d'accueil/);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergedAt: null, baselineSnapshot: null });
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toEqual(["NOT_MERGEABLE"]);
  });

  it("« / » absent de l'instantané : même refus ; adresse absolue reconnue comme « / »", async () => {
    const site = await mkSite();
    await mkReco(site.id, 7);
    vi.mocked(ce.captureSiteSnapshot).mockResolvedValue({ ...BASELINE, pages: [{ ...BASELINE.pages[0], url: "/tarifs" }] });
    const { fns, port } = makePort();
    await run({ github: port });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    vi.mocked(ce.captureSiteSnapshot).mockResolvedValue({ ...BASELINE, pages: [{ ...BASELINE.pages[0], url: "https://exemple.com/" }] });
    await run({ github: port });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
  });
});

describe("réconciliation : attribution et journal", () => {
  it("pull request fusionnée AVANT l'intention (par une personne) : intention annulée, pas de DEPLOYING, pas d'événement MERGED", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort({ 7: liveOk({ state: "MERGED" }) });
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date(NOW.getTime() - 3_600_000) });
    const out = await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergedAt: null, mergeCommitSha: null, deployState: null });
    // Fusion faite à la main : la recommandation est terminée (jamais bloquée), sans suivi de déploiement de l'autopilote.
    expect((await reload(reco.id)).status).toBe("DONE");
    expect(await events("MERGED")).toHaveLength(0);
    expect(out.notes.join(" ")).toMatch(/avant l'intention/);
  });

  it("fusion datée par GitHub quelques secondes AVANT l'intention (écart d'horloge, sous 120 s) : c'est la nôtre, déploiement suivi", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort({ 7: liveOk({ state: "MERGED" }) });
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date(NOW.getTime() - 90_000) });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: MERGE_SHA });
    expect((await reload(reco.id)).status).toBe("DEPLOYING");
    expect(await events("MERGED")).toHaveLength(1);
  });

  it("fusion datée par GitHub plus de 120 s AVANT l'intention : fusion manuelle, recommandation terminée", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort({ 7: liveOk({ state: "MERGED" }) });
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date(NOW.getTime() - 121_000) });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergedAt: null });
    expect((await reload(reco.id)).status).toBe("DONE");
    expect(await events("MERGED")).toHaveLength(0);
  });

  it("date de fusion inconnue : pas d'attribution, l'intention reste", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort();
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: null });
    const out = await run({ github: port });
    expect(out.errors.join(" ")).toMatch(/date de fusion inconnue/);
    expect(await e.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT" });
  });

  it("événement MERGED manquant écrit par la réconciliation, sans doublon aux passages suivants", async () => {
    const site = await mkSite();
    // Arrêt après la confirmation : commit enregistré, statut resté READY_TO_MERGE, aucun événement.
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: MERGE_SHA });
    const { fns, port } = makePort();
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date(NOW.getTime() + 5_000) });
    await run({ github: port });
    await run({ github: port });
    expect(await events("MERGED")).toHaveLength(1);
    expect((await reload(reco.id)).status).toBe("DEPLOYING");
  });

  it("événement MERGED déjà présent : pas de doublon", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    await db.prisma.autopilotEvent.create({ data: { type: "MERGED", siteId: site.id, recommendationId: reco.id, actor: "AUTOPILOT", severity: "INFO", message: "déjà là" } });
    const { fns, port } = makePort();
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: NOW });
    await run({ github: port });
    expect(await events("MERGED")).toHaveLength(1);
    expect((await reload(reco.id)).status).toBe("DEPLOYING");
  });
});

describe("fusion refusée par GitHub : levée de l'attente", () => {
  it("MERGE_REFUSED levée (ATTENTION_CLEARED) quand la pull request reçoit un nouveau commit, pas avant", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const { fns, port } = makePort();
    fns.mergePullRequest.mockResolvedValueOnce({ merged: false, commitSha: null, message: "Base branch policy prevents the merge", reason: "REFUSED" });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "MERGE_REFUSED" });
    const raised = await events("ATTENTION_RAISED");
    expect(JSON.parse(raised[0].detail ?? "{}")).toMatchObject({ headSha: SHA });

    // Même commit : l'attente reste, aucune nouvelle tentative.
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "MERGE_REFUSED" });
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);

    // Nouveau commit : l'attente est levée ; le verdict n'est plus utilisable, la vérification est à refaire.
    fns.getPullRequest.mockResolvedValue(liveOk({ headSha: "b".repeat(40) }));
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: null });
    expect(await events("ATTENTION_CLEARED")).toHaveLength(1);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect((await events("MERGE_BLOCKED")).map((x) => x.rule)).toContain("VERIFIER_REQUIRED");
  });
});

describe("intention restée sans confirmation depuis trop longtemps", () => {
  const stuck = async (ageMinutes: number) => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, {}, { mergedBy: "AUTOPILOT", mergedAt: new Date(NOW.getTime() - ageMinutes * 60_000), mergeCommitSha: null });
    const { fns, port } = makePort();
    fns.getMergeInfo.mockRejectedValue(new GithubIndisponible("GitHub injoignable"));
    return { reco, fns, port };
  };

  it("moins de 30 minutes : aucune attente posée", async () => {
    const { reco, port } = await stuck(10);
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: null, mergedBy: "AUTOPILOT" });
    expect(await events("ATTENTION_RAISED")).toHaveLength(0);
  });

  it("plus de 30 minutes : attente MERGE_REFUSED et ATTENTION_RAISED une seule fois", async () => {
    const { reco, port } = await stuck(45);
    await run({ github: port });
    await run({ github: port });
    expect(await e.getRecState(reco.id)).toMatchObject({ attentionReason: "MERGE_REFUSED" });
    const raised = await events("ATTENTION_RAISED");
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ severity: "WARNING" });
    expect(raised[0].message).toMatch(/plus de 30 minutes : vérifiez la PR sur GitHub/);
  });

  it("levée quand la réconciliation aboutit : confirmée ou annulée", async () => {
    const confirmed = await stuck(45);
    await run({ github: confirmed.port });
    expect(await e.getRecState(confirmed.reco.id)).toMatchObject({ attentionReason: "MERGE_REFUSED" });
    confirmed.fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: NOW });
    await run({ github: confirmed.port });
    expect(await e.getRecState(confirmed.reco.id)).toMatchObject({ attentionReason: null, mergeCommitSha: MERGE_SHA });
    expect((await reload(confirmed.reco.id)).status).toBe("DEPLOYING");
    expect(await events("ATTENTION_CLEARED")).toHaveLength(1);
  });

  it("levée quand l'intention est annulée (pull request non fusionnée)", async () => {
    const cancelled = await stuck(45);
    await run({ github: cancelled.port });
    cancelled.fns.getMergeInfo.mockResolvedValue({ merged: false, commitSha: null, mergedAt: null });
    cancelled.fns.getPullRequest.mockResolvedValue(liveOk({ checks: "PENDING" }));
    await run({ github: cancelled.port });
    expect(await e.getRecState(cancelled.reco.id)).toMatchObject({ attentionReason: null, mergedBy: null });
    expect(await events("ATTENTION_CLEARED")).toHaveLength(1);
  });

  it("une recommandation en cours de vérification (VERIFYING) avec intention est aussi réconciliée", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, { status: "VERIFYING" }, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    const { fns, port } = makePort();
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: NOW });
    await run({ github: port });
    expect((await reload(reco.id)).status).toBe("DEPLOYING");
  });
});

describe("garde-fous techniques avant fusion (PR-5)", () => {
  async function seedAuditIssue(siteId: string, pageUrl: string, checkId: string, severity: "ERROR" | "WARNING" = "ERROR") {
    const audit = await db.prisma.siteAudit.create({
      data: { siteId, status: "SUCCESS", trigger: "MANUAL", startedAt: NOW, finishedAt: NOW },
    });
    const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: pageUrl, statusCode: 200 } });
    await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId, severity } });
    return { audit, page };
  }

  it("refuse la fusion automatique ET manuelle (assessRecommendationMerge / mergeRecommendationNow) si AuditIssue ERROR ouvert sur la page cible", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex", "ERROR");
    const reco = await mkReco(site.id, 7, {
      source: "IDEA",
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "PREVIEW_READY",
    });
    const { fns, port } = makePort();

    // 1. Fusion automatique (processCandidate)
    const auto = await run({ github: port });
    expect(auto.processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    const blocked = await events("MERGE_BLOCKED");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].message).toMatch(/bloquée par 1 problème technique ouvert/i);
    expect(blocked[0].message).toMatch(/noindex/i);

    // 2. Fusion manuelle (assessRecommendationMerge + mergeRecommendationNow)
    const assessment = await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(assessment.ok).toBe(false);
    if (!assessment.ok) {
      expect(assessment.code).toBe("BLOQUE");
      expect(assessment.message).toMatch(/problème technique ouvert/i);
    }
    const manual = await f.mergeRecommendationNow(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(manual.merged).toBe(false);
    if (!manual.merged) {
      expect(manual.code).toBe("BLOQUE");
      expect(manual.message).toMatch(/problème technique ouvert/i);
    }
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("refuse la fusion automatique ET manuelle si SeoAlert OPEN bloquante (page_error) sur la page cible", async () => {
    const site = await mkSite();
    await db.prisma.seoAlert.create({
      data: {
        siteId: site.id,
        kind: "page_error",
        dedupKey: "k-page-500",
        subject: "https://exemple.com/tarifs",
        title: "Page en erreur : /tarifs (HTTP 500)",
        detail: JSON.stringify({ page: "https://exemple.com/tarifs", after: 500 }),
        severity: "critical",
        status: "OPEN",
      },
    });
    const reco = await mkReco(site.id, 7, {
      source: "AUDIT",
      sourceRef: "title-missing",
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "PREVIEW_READY",
    });
    const { fns, port } = makePort();

    const auto = await run({ github: port });
    expect(auto.processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED"))[0].message).toContain("HTTP 500");

    const manual = await f.mergeRecommendationNow(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(manual).toMatchObject({ merged: false, code: "BLOQUE" });
    if (!manual.merged) expect(manual.message).toContain("HTTP 500");
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("autorise la fusion auto et manuelle si PR correctrice AUDIT corrige le seul AuditIssue prod et que la preview smoke est verte", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex", "ERROR");
    const recoAuto = await mkReco(site.id, 7, {
      source: "AUDIT",
      sourceRef: "canonical-to-noindex",
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "PREVIEW_READY",
    });
    const { fns, port } = makePort();

    // Évaluation manuelle : autorisée (resolvedByPr lève le blocage)
    const assessment = await f.assessRecommendationMerge(recoAuto.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(assessment.ok).toBe(true);

    // Fusion automatique : passe
    const out = await run({ github: port });
    expect(out.processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);
    expect((await reload(recoAuto.id)).status).toBe("DEPLOYING");
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("refuse même une PR correctrice AUDIT si un autre AuditIssue ERROR reste ouvert ou si la preview smoke a échoué", async () => {
    const site = await mkSite();
    const { audit, page } = await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex", "ERROR");
    await db.prisma.auditIssue.create({
      data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" },
    });
    const recoMulti = await mkReco(site.id, 7, {
      source: "AUDIT",
      sourceRef: "canonical-to-noindex",
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "PREVIEW_READY",
    });
    const { fns, port } = makePort();

    // Autre erreur non corrigée par la PR -> bloqué
    const assessmentOther = await f.assessRecommendationMerge(recoMulti.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(assessmentOther.ok).toBe(false);
    if (!assessmentOther.ok) {
      expect(assessmentOther.code).toBe("BLOQUE");
      expect(assessmentOther.message).toMatch(/Titres absents/i);
    }

    // Supprime l'autre erreur, mais la preview smoke a échoué (PREVIEW_FAILED) -> toujours bloqué
    await db.prisma.auditIssue.deleteMany({ where: { checkId: "title-missing" } });
    await db.prisma.seoRecommendation.update({
      where: { id: recoMulti.id },
      data: {
        status: "PR_OPEN",
        integrationState: "PREVIEW_FAILED",
        lastError: "Test d'intégration : SEO : /tarifs — La page est en noindex (en-tête HTTP X-Robots-Tag).",
      },
    });
    const assessmentRed = await f.assessRecommendationMerge(recoMulti.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(assessmentRed.ok).toBe(false);
    if (!assessmentRed.ok) {
      expect(assessmentRed.code).toBe("BLOQUE");
      expect(assessmentRed.message).toMatch(/X-Robots-Tag|prévisualisation/i);
    }
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("extrait aussi les checkId corrigés depuis SeoEvidence.facts pour une PR correctrice AUDIT", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex", "ERROR");
    const reco = await mkReco(site.id, 7, {
      source: "AUDIT",
      sourceRef: null,
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "PREVIEW_READY",
    });
    await db.prisma.seoEvidence.create({
      data: {
        recommendationId: reco.id,
        siteId: site.id,
        fingerprint: "ev-audit-fp",
        source: "AUDIT",
        sourceRef: "audit-1",
        observedAt: NOW,
        expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
        capturedAt: NOW,
        facts: JSON.stringify({ checkId: "canonical-to-noindex", count: 1 }),
        hypothesis: "Correction de la balise canonique vers une page en noindex.",
        confidence: 0.95,
        risk: "LOW",
        expectedImpact: "Indexation rétablie sur la page cible.",
        successCriterion: "Le contrôle canonical-to-noindex ne remonte plus d'erreur.",
        eligible: true,
        blockers: "[]",
      },
    });
    const { port } = makePort();
    const assessment = await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(assessment.ok).toBe(true);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("refuse une PR correctrice AUDIT tant que la preview n'est pas PREVIEW_READY (null ou PENDING)", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex", "ERROR");
    const { fns, port } = makePort();

    for (const integrationState of [null, "PENDING"] as const) {
      const reco = await mkReco(site.id, integrationState === null ? 11 : 12, {
        source: "AUDIT",
        sourceRef: "canonical-to-noindex",
        pageUrl: "https://exemple.com/tarifs",
        integrationState,
      });

      const assessment = await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
      expect(assessment.ok, String(integrationState)).toBe(false);
      if (!assessment.ok) {
        expect(assessment.code).toBe("BLOQUE");
        expect(assessment.message).toMatch(/noindex/i);
      }
      const manual = await f.mergeRecommendationNow(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
      expect(manual, String(integrationState)).toMatchObject({ merged: false, code: "BLOQUE" });
    }

    const auto = await run({ github: port });
    expect(auto.processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("bloque aussi la fusion si integrationState vaut BUILD_FAILED (même sans erreur d'audit prod)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 13, {
      status: "PR_OPEN",
      source: "IDEA",
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "BUILD_FAILED",
      lastError: "Test d'intégration : Étape « build » en échec.",
    });
    const { fns, port } = makePort();

    const assessment = await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(assessment.ok).toBe(false);
    if (!assessment.ok) {
      expect(assessment.code).toBe("BLOQUE");
      expect(assessment.message).toMatch(/build/i);
    }

    const manual = await f.mergeRecommendationNow(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(manual).toMatchObject({ merged: false, code: "BLOQUE" });
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("audit de plus de 14 jours : ne bloque plus seul la fusion, jugé à l'horloge du passage", async () => {
    const site = await mkSite();
    const { audit } = await seedAuditIssue(site.id, "https://exemple.com/tarifs", "title-missing", "ERROR");
    const reco = await mkReco(site.id, 14, { source: "IDEA", pageUrl: "https://exemple.com/tarifs", integrationState: "PREVIEW_READY" });
    const { port } = makePort();
    const assess = () => f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect((await assess()).ok).toBe(false);

    const old = new Date(NOW.getTime() - 15 * 86_400_000);
    await db.prisma.siteAudit.update({ where: { id: audit.id }, data: { startedAt: old, finishedAt: old } });
    expect((await assess()).ok).toBe(true);
  });

  it("PR née d'une alerte : débloquée par sa prévisualisation verte ; celle d'une autre alerte reste bloquée", async () => {
    const site = await mkSite();
    const pageUrl = "https://exemple.com/tarifs";
    const mkAlert = (kind: string, subject: string) =>
      db.prisma.seoAlert.create({
        data: { siteId: site.id, kind, dedupKey: `k-${kind}`, subject, title: `Alerte ${kind}`, detail: JSON.stringify({ page: pageUrl, after: 404 }), status: "OPEN" },
      });
    const { port } = makePort();
    let pr = 20;
    const assess = async (sourceRef: string, integrationState: string | null) => {
      const reco = await mkReco(site.id, ++pr, { source: "ALERT", sourceRef, pageUrl, integrationState });
      return (await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port })).ok;
    };

    const down = await mkAlert("page_error", pageUrl);
    expect(await assess(down.id, "PREVIEW_READY")).toBe(true);
    expect(await assess(down.id, null)).toBe(false);
    expect(await assess("alerte-inconnue", "PREVIEW_READY")).toBe(false);

    const blocking = await mkAlert("new_blocking_issue", "canonical-to-noindex");
    expect(await assess(blocking.id, "PREVIEW_READY")).toBe(false); // la page reste en erreur par ailleurs
    await db.prisma.seoAlert.update({ where: { id: down.id }, data: { status: "RESOLVED" } });
    expect(await assess(blocking.id, "PREVIEW_READY")).toBe(true);
  });

  it("contrôle non abouti : le message demande de recontrôler, sans parler de page cassée", async () => {
    const { formatPublicationBlockersMessage } = await import("@/lib/seo/publication/recommendation-gate");
    const message = formatPublicationBlockersMessage(
      {
        blocked: true,
        inconclusive: true,
        blockers: [{ source: "preflight", severity: "error", code: "http_status", message: "Le site n'a pas répondu.", inconclusive: true }],
        warnings: [],
        resolvedByPr: [],
      },
      7,
    );
    expect(message).toMatch(/^Fusion de la PR n°7 en attente : page à recontrôler/);
    expect(message).not.toMatch(/bloquée/);
  });
});
