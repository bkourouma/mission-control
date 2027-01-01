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
      integrationBranch: "claude/integration",
      integrationSha: SHA,
      createdAt: new Date(NOW.getTime() - (100 - n) * 60_000),
      ...extra,
    },
  });
  if (state) await e.patchRecState(reco.id, { verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: SHA, ...state });
  return reco;
}

/** Empreinte de ce que la carte montrerait maintenant. */
async function fingerprintOf(id: string, github: AutopilotGithub) {
  const res = await f.assessRecommendationMerge(id, { origine: "HUMAN", now: NOW, env: ENV, github });
  return res.ok ? (res.guardrails.find((g) => g.fingerprint)?.fingerprint ?? null) : null;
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
    expect(blocked[0]).toMatchObject({ rule: "PUBLICATION_BLOCKED", recommendationId: reco.id });
    expect(blocked[0].message).toMatch(/relancez un audit/);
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
    await mkReco(site.id, 7, {
      source: "AUDIT",
      sourceRef: "title-missing",
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "PREVIEW_READY",
    });
    const content = await mkReco(site.id, 8, { source: "IDEA", pageUrl: "https://exemple.com/tarifs", integrationState: "PREVIEW_READY" });
    const { fns, port } = makePort();

    const auto = await run({ github: port });
    expect(auto.processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED"))[0].message).toContain("HTTP 500");

    const manual = await f.mergeRecommendationNow(content.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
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

  it("deux PR correctrices sur une page à deux erreurs : aucune ne bloque l'autre ; une PR de contenu reste bloquée", async () => {
    const site = await mkSite();
    const pageUrl = "https://exemple.com/tarifs";
    const { audit, page } = await seedAuditIssue(site.id, pageUrl, "canonical-to-noindex");
    await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" } });
    const { fns, port } = makePort();
    const assess = (id: string) => f.assessRecommendationMerge(id, { origine: "HUMAN", now: NOW, env: ENV, github: port });

    const content = await mkReco(site.id, 6, { source: "IDEA", pageUrl, integrationState: "PREVIEW_READY" });
    expect(await assess(content.id)).toMatchObject({ ok: false, code: "BLOQUE" });
    const unrelated = await mkReco(site.id, 5, { source: "AUDIT", sourceRef: "h1-missing", pageUrl, integrationState: "PREVIEW_READY" });
    expect(await assess(unrelated.id)).toMatchObject({ ok: true, guardrails: [{ code: "PAGE_EN_ERREUR" }] });

    const fixes = [
      await mkReco(site.id, 7, { source: "AUDIT", sourceRef: "canonical-to-noindex", pageUrl, integrationState: "PREVIEW_READY" }),
      await mkReco(site.id, 8, { source: "AUDIT", sourceRef: "title-missing", pageUrl, integrationState: "PREVIEW_READY" }),
    ];
    for (const fix of fixes) expect(await assess(fix.id)).toMatchObject({ ok: true, guardrails: [] });
    expect((await run({ github: port })).processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledTimes(1);

    // L'autre erreur reste listée, en avertissement.
    const { evaluateRecommendationPublicationGate } = await import("@/lib/seo/publication/recommendation-gate");
    const rec = (await (await import("../superviseur/store")).getRecommendation(fixes[1].id))!;
    const gate = await evaluateRecommendationPublicationGate(rec, { now: NOW });
    expect(gate?.resolvedByPr.map((b) => b.code)).toEqual(["title-missing"]);
    expect(gate?.warnings.map((w) => w.code)).toEqual(["canonical-to-noindex"]);
    expect(gate?.warnings[0].message).toMatch(/déjà en ligne avant cette PR/);
  });

  it("site d'essai en échec : bloque même une PR correctrice", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex");
    const reco = await mkReco(site.id, 7, {
      status: "PR_OPEN",
      source: "AUDIT",
      sourceRef: "canonical-to-noindex",
      pageUrl: "https://exemple.com/tarifs",
      integrationState: "PREVIEW_FAILED",
      lastError: "Test d'intégration : SEO : /tarifs — La page est en noindex (en-tête HTTP X-Robots-Tag).",
    });
    const { port } = makePort();
    const assessment = await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(assessment).toMatchObject({ ok: false, code: "BLOQUE" });
    if (!assessment.ok) expect(assessment.message).toMatch(/X-Robots-Tag/);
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

  it("PR correctrice sans site d'essai vert : jamais seule ; une personne peut passer outre avec un accord explicite", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex", "ERROR");
    const { fns, port } = makePort();
    const deps = { origine: "HUMAN" as const, now: NOW, env: ENV, github: port };
    const recos = [];
    for (const integrationState of [null, "PENDING"] as const) {
      const reco = await mkReco(site.id, integrationState === null ? 11 : 12, {
        source: "AUDIT",
        sourceRef: "canonical-to-noindex",
        pageUrl: "https://exemple.com/tarifs",
        integrationState,
        integrationSha: null, // jamais essayée
      });
      recos.push(reco);
      const assessment = await f.assessRecommendationMerge(reco.id, deps);
      expect(assessment, String(integrationState)).toMatchObject({ ok: true, guardrails: [{ code: "PREVIEW_MANQUANTE", message: expect.stringMatching(/aucun site d'essai/) }] });
      expect(await f.mergeRecommendationNow(reco.id, deps)).toMatchObject({ merged: false, code: "CONFIRMATION_REQUISE" });
      expect(await f.mergeRecommendationNow(reco.id, { ...deps, acceptedGuardrails: ["VERIFIER_ABSENT"] })).toMatchObject({ merged: false, code: "CONFIRMATION_REQUISE" });
    }
    expect((await run({ github: port })).processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await events("MERGE_BLOCKED"))[0].message).toMatch(/demandez la fusion au superviseur dans le chat/);

    expect(await f.mergeRecommendationNow(recos[0].id, { ...deps, acceptedGuardrails: ["PREVIEW_MANQUANTE"], acceptedFingerprint: await fingerprintOf(recos[0].id, port) })).toMatchObject({ merged: true });
  });

  it("site d'essai en échec sur le dernier commit, verdict jamais transmis : la PR correctrice n'est pas fusionnée seule", async () => {
    const SHA_B = "b".repeat(40);
    const { applyPrSnapshot, prSnapshotSchema } = await import("../superviseur/pr-status");
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "canonical-to-noindex");
    const reco = await mkReco(
      site.id,
      7,
      { source: "AUDIT", sourceRef: "canonical-to-noindex", pageUrl: "https://exemple.com/tarifs", ciState: "SUCCESS", integrationSha: null },
      { verifiedHeadSha: SHA_B },
    );
    const url = "https://github.com/acme/exemple/pull/7";
    const relay = (headSha: string, integrations: unknown[]) =>
      applyPrSnapshot(prSnapshotSchema.parse({ version: 1, pullRequests: [{ repo: "acme/exemple", number: 7, url, branch: "claude/seo-7", state: "OPEN", status: "READY_TO_MERGE", headSha }], integrations }));
    const verdict = (heads?: Record<string, string>) => ({ repo: "acme/exemple", branch: "claude/integration", verdict: "READY_TO_MERGE", pullRequests: [7], ...(heads ? { heads } : {}) });
    const { fns, port } = makePort({ 7: liveOk({ headSha: SHA_B }) });
    const deps = { origine: "HUMAN" as const, now: NOW, env: ENV, github: port };
    const { evaluatePublicationGates } = await import("@/lib/seo/publication/recommendation-gate");
    const shown = async () => (await evaluatePublicationGates([(await (await import("../superviseur/store")).getRecommendation(reco.id))!], { now: NOW })).get(reco.id)!;

    // Commit A testé avec succès ; puis commit B, en échec sur le site d'essai, mais le lot a changé : le relais n'envoie rien.
    await relay(SHA, [verdict({ 7: SHA })]);
    expect((await shown()).resolvedByPr).toHaveLength(1);
    expect((await run({ github: port })).processed).toBe(0);
    await relay(SHA_B, []);
    expect(await reload(reco.id)).toMatchObject({ integrationState: "PENDING", integrationSha: SHA });
    expect((await run({ github: port })).processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect(await f.assessRecommendationMerge(reco.id, deps)).toMatchObject({ ok: true, guardrails: [{ code: "PREVIEW_MANQUANTE", message: expect.stringMatching(/Nouvel essai attendu sur le dernier commit/) }] });
    // Le bandeau n'annonce plus de correction.
    expect(await shown()).toMatchObject({ blocked: true, resolvedByPr: [], override: { reason: "preview_outdated" } });

    // Ancien relais, qui ne transmet pas le commit testé : rien n'est prouvé.
    await relay(SHA_B, [verdict()]);
    expect((await run({ github: port })).processed).toBe(0);
    // Le commit B est testé avec succès : la fusion part.
    await relay(SHA_B, [verdict({ 7: SHA_B })]);
    expect((await run({ github: port })).processed).toBe(1);
    expect(fns.mergePullRequest).toHaveBeenCalledWith("acme/exemple", 7, { sha: SHA_B, method: "squash" });
  });

  it("conflit dans le lot essayé : jamais fusionnée sans accord, avec ou sans page visée, commit testé connu ou non", async () => {
    const site = await mkSite();
    const { fns, port } = makePort();
    const deps = { origine: "HUMAN" as const, now: NOW, env: ENV, github: port };
    for (const [pr, extra] of [[7, { pageUrl: "https://exemple.com/tarifs" }], [8, { pageUrl: null, integrationSha: null }]] as const) {
      const reco = await mkReco(site.id, pr, { source: "IDEA", integrationState: "CONFLICT", ...extra });
      expect(await f.assessRecommendationMerge(reco.id, deps)).toMatchObject({ ok: true, guardrails: [{ code: "PREVIEW_MANQUANTE", message: expect.stringMatching(/conflit/) }] });
      expect(await f.mergeRecommendationNow(reco.id, deps)).toMatchObject({ merged: false, code: "CONFIRMATION_REQUISE" });
    }
    expect((await run({ github: port })).processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
  });

  describe("page sans blocage : le dernier essai doit porter sur le commit de tête", () => {
    const SHA_B = "b".repeat(40);
    const pageUrl = "https://exemple.com/tarifs";
    const relay = async (integrations: unknown[] = []) => {
      const { applyPrSnapshot, prSnapshotSchema } = await import("../superviseur/pr-status");
      const pr = (number: number) => ({ repo: "acme/exemple", number, url: `https://github.com/acme/exemple/pull/${number}`, branch: `claude/seo-${number}`, state: "OPEN", status: "READY_TO_MERGE", headSha: SHA_B });
      return applyPrSnapshot(prSnapshotSchema.parse({ version: 1, pullRequests: [pr(7), pr(8)], integrations }), { now: () => NOW });
    };
    const verdict = (value = "READY_TO_MERGE") => ({ repo: "acme/exemple", branch: "claude/integration", verdict: value, pullRequests: [7, 8], heads: { 7: SHA_B, 8: SHA_B } });
    const portB = () => makePort({ 7: liveOk({ headSha: SHA_B }), 8: liveOk({ number: 8, headSha: SHA_B }) });
    const mk = (siteId: string, pr: number, extra: Record<string, unknown> = {}) =>
      mkReco(siteId, pr, { source: "IDEA", pageUrl, ciState: "SUCCESS", integrationState: "PREVIEW_READY", ...extra }, { verifiedHeadSha: SHA_B });

    it("commit testé connu et différent : attend un nouvel essai, avec ou sans page visée ; accord explicite en manuel ; l'essai refait débloque", async () => {
      const site = await mkSite();
      const recos = [await mk(site.id, 7), await mk(site.id, 8, { pageUrl: null })];
      const { fns, port } = portB();
      const deps = { origine: "HUMAN" as const, now: NOW, env: ENV, github: port };
      // Avant même que le suivi ait vu le commit B (état encore PREVIEW_READY), puis après.
      for (const state of ["PREVIEW_READY", "PENDING"]) {
        for (const r of recos) {
          expect((await reload(r.id)).integrationState).toBe(state);
          expect(await f.assessRecommendationMerge(r.id, deps)).toMatchObject({ ok: true, guardrails: [{ code: "PREVIEW_MANQUANTE", message: expect.stringMatching(/Nouvel essai attendu/) }] });
          expect(await f.mergeRecommendationNow(r.id, deps)).toMatchObject({ merged: false, code: "CONFIRMATION_REQUISE" });
        }
        expect((await run({ github: port })).processed).toBe(0);
        await relay();
      }
      const lines = await events("MERGE_BLOCKED");
      expect(lines.map((x) => x.recommendationId).sort()).toEqual(recos.map((r) => r.id).sort());
      for (const x of lines) expect(x).toMatchObject({ rule: "PUBLICATION_BLOCKED", message: expect.stringMatching(/Nouvel essai attendu sur le dernier commit/) });

      // Nouvel essai en échec : toujours bloquée, et plus franchissable.
      await relay([verdict("NEEDS_FIX")]);
      expect(await f.assessRecommendationMerge(recos[0].id, deps)).toMatchObject({ ok: false, code: "BLOQUE" });
      expect(fns.mergePullRequest).not.toHaveBeenCalled();

      await relay([verdict()]);
      expect((await run({ github: port })).processed).toBe(1);
      expect(fns.mergePullRequest).toHaveBeenCalledWith("acme/exemple", 7, { sha: SHA_B, method: "squash" });
    });

    it("commit testé jamais transmis (ancien relais) : fusion automatique comme avant, même après un nouveau commit", async () => {
      const site = await mkSite();
      const reco = await mk(site.id, 7, { integrationSha: null });
      const { port } = portB();
      await relay([{ ...verdict(), heads: undefined }]);
      await relay();
      expect(await reload(reco.id)).toMatchObject({ integrationState: "PREVIEW_READY", integrationSha: null });
      expect((await run({ github: port })).processed).toBe(1);
    });

    it("relais muet : une personne est appelée après 3 jours, et un essai tardif débloque la PR", async () => {
      const site = await mkSite();
      const reco = await mk(site.id, 7);
      const { port } = portB();
      const day = (d: number) => f.runAutoMerge({ now: new Date(NOW.getTime() + d * 86_400_000) }, { env: ENV, github: port });
      await relay();
      for (const d of [0, 1, 2]) await day(d);
      expect((await e.getRecState(reco.id))?.attentionReason).toBeNull();
      await day(3);
      expect((await e.getRecState(reco.id))?.attentionReason).toBe("PUBLICATION_BLOCKED");
      expect((await events("ATTENTION_RAISED"))[0].message).toMatch(/^Bloquée depuis .*Nouvel essai attendu/);
      await relay([verdict()]);
      expect((await day(4)).processed).toBe(1);
      expect((await e.getRecState(reco.id))?.attentionReason).toBeNull();
    });
  });

  it("PR correctrice sans site d'essai : l'accord nomme les autres erreurs en ligne, pas celle qu'elle corrige", async () => {
    const site = await mkSite();
    const pageUrl = "https://exemple.com/tarifs";
    const { audit, page } = await seedAuditIssue(site.id, pageUrl, "canonical-to-noindex");
    await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" } });
    const reco = await mkReco(site.id, 7, { source: "AUDIT", sourceRef: "canonical-to-noindex", pageUrl });
    const { port } = makePort();
    const res = await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
    expect(res).toMatchObject({ ok: true, guardrails: [{ code: "PREVIEW_MANQUANTE", liveErrors: [expect.stringMatching(/Titres absents/)] }] });
    if (res.ok) {
      expect(res.guardrails[0].message).toMatch(/ne corrige pas : .*Titres absents/);
      expect(res.guardrails[0].message).not.toMatch(/noindex/i);
    }
  });

  it("PR d'audit qui ne corrige aucun blocage ouvert : jamais seule, possible avec un accord explicite ; site fermé à Google : jamais", async () => {
    const site = await mkSite();
    const { audit } = await seedAuditIssue(site.id, "https://exemple.com/tarifs", "title-missing");
    const reco = await mkReco(site.id, 7, { source: "AUDIT", sourceRef: "h1-missing", pageUrl: "https://exemple.com/tarifs", integrationState: "PREVIEW_READY" });
    const { fns, port } = makePort();
    const deps = { origine: "HUMAN" as const, now: NOW, env: ENV, github: port };
    expect((await run({ github: port })).processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();

    const robots = await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: null, checkId: "robots-blocks-all", severity: "ERROR" } });
    expect(await f.assessRecommendationMerge(reco.id, deps)).toMatchObject({ ok: false, code: "BLOQUE" });
    await db.prisma.auditIssue.delete({ where: { id: robots.id } });

    expect(await f.mergeRecommendationNow(reco.id, { ...deps, acceptedGuardrails: ["PREVIEW_MANQUANTE"] })).toMatchObject({ merged: false, code: "CONFIRMATION_REQUISE", message: expect.stringMatching(/Titres absents/) });
    expect(await f.mergeRecommendationNow(reco.id, { ...deps, acceptedGuardrails: ["PAGE_EN_ERREUR"], acceptedFingerprint: await fingerprintOf(reco.id, port) })).toMatchObject({ merged: true });
  });

  it("bloquée depuis 3 jours puis en conflit ou en échec de contrôles : le nouveau motif prend la place de l'ancien", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "title-missing");
    const extra = { source: "IDEA", pageUrl: "https://exemple.com/tarifs" };
    const conflict = await mkReco(site.id, 7, extra, { attentionReason: "PUBLICATION_BLOCKED", attentionAt: NOW });
    const failing = await mkReco(site.id, 8, extra, { attentionReason: "PUBLICATION_BLOCKED", attentionAt: NOW });
    const { port } = makePort({ 7: liveOk({ mergeable: false }), 8: liveOk({ number: 8, checks: "FAILURE" }) });
    await run({ github: port });
    expect((await e.getRecState(conflict.id))?.attentionReason).toBe("MERGE_CONFLICT");
    expect((await e.getRecState(failing.id))?.attentionReason).toBe("CI_FAILING");
  });

  it("l'attention PUBLICATION_BLOCKED disparaît à la fusion par le chat, à la fusion à la main et au rejet, pas une autre attention", async () => {
    const store = await import("../superviseur/store");
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "title-missing");
    const blocked = { attentionReason: "PUBLICATION_BLOCKED" as const, attentionAt: NOW };
    const chat = await mkReco(site.id, 7, { sourceRef: "h1-missing", pageUrl: "https://exemple.com/tarifs", integrationState: "PREVIEW_READY" }, blocked);
    const byHand = await mkReco(site.id, 8, {}, blocked);
    const dismissed = await mkReco(site.id, 9, { prUrl: null }, blocked);
    const other = await mkReco(site.id, 10, { prUrl: null }, { attentionReason: "VERIFIER_REFUSED", attentionAt: NOW });
    const { port } = makePort();
    await store.moveRecommendation(byHand.id, "MERGED", {}, NOW);
    for (const r of [dismissed, other]) await store.dismissRecommendation(r.id, { now: NOW });
    for (const r of [byHand, dismissed]) expect((await e.getRecState(r.id))?.attentionReason).toBeNull();
    expect(await f.mergeRecommendationNow(chat.id, { origine: "HUMAN", now: NOW, env: ENV, github: port, acceptedGuardrails: ["PAGE_EN_ERREUR"], acceptedFingerprint: await fingerprintOf(chat.id, port) })).toMatchObject({ merged: true });
    expect((await e.getRecState(chat.id))?.attentionReason).toBeNull();
    expect((await e.getRecState(other.id))?.attentionReason).toBe("VERIFIER_REFUSED");
    expect((await events("ATTENTION_CLEARED")).map((x) => x.recommendationId).sort()).toEqual([chat.id, byHand.id, dismissed.id].sort());
  });

  it("conflit ou contrôles en échec : signalés, même si la page a aussi un problème", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "title-missing");
    const conflict = await mkReco(site.id, 7, { source: "IDEA", pageUrl: "https://exemple.com/tarifs" });
    const failing = await mkReco(site.id, 8, { source: "IDEA", pageUrl: "https://exemple.com/tarifs" });
    const { port } = makePort({ 7: liveOk({ number: 7, mergeable: false }), 8: liveOk({ number: 8, checks: "FAILURE" }) });
    await run({ github: port });
    expect(await e.getRecState(conflict.id)).toMatchObject({ attentionReason: "MERGE_CONFLICT" });
    expect(await e.getRecState(failing.id)).toMatchObject({ attentionReason: "CI_FAILING" });
  });

  it("blocage visible : une ligne par jour et par recommandation, attention après 3 jours continus, levée quand la page est réparée", async () => {
    const site = await mkSite();
    const { audit } = await seedAuditIssue(site.id, "https://exemple.com/tarifs", "title-missing");
    const recos = [7, 8].map((pr) => mkReco(site.id, pr, { source: "IDEA", pageUrl: "https://exemple.com/tarifs" }));
    const [a, b] = await Promise.all(recos);
    const { port } = makePort();
    const day = (d: number) => f.runAutoMerge({ now: new Date(NOW.getTime() + d * 86_400_000) }, { env: ENV, github: port });
    const lines = async (id: string, type: string) => (await events(type)).filter((x) => x.recommendationId === id);

    await day(0);
    await day(0);
    for (const id of [a.id, b.id]) expect(await lines(id, "MERGE_BLOCKED")).toHaveLength(1);
    await day(1);
    await day(2);
    expect((await e.getRecState(a.id))?.attentionReason).toBeNull();
    await day(3);
    await day(3);
    expect((await e.getRecState(a.id))?.attentionReason).toBe("PUBLICATION_BLOCKED");
    const raised = await lines(a.id, "ATTENTION_RAISED");
    expect(raised).toHaveLength(1);
    expect(raised[0].message).toMatch(/^Bloquée depuis le 31\/10\/2026\. .*Titres absents/);

    await db.prisma.auditIssue.deleteMany({ where: { auditId: audit.id } });
    expect((await day(4)).processed).toBe(1);
    expect(await lines(a.id, "ATTENTION_CLEARED")).toHaveLength(1);
  });

  it("blocage interrompu plus de deux jours : le compte des 3 jours repart", async () => {
    const site = await mkSite();
    await seedAuditIssue(site.id, "https://exemple.com/tarifs", "title-missing");
    const reco = await mkReco(site.id, 7, { source: "IDEA", pageUrl: "https://exemple.com/tarifs" });
    const { port } = makePort();
    for (const d of [0, 1, 5, 6]) await f.runAutoMerge({ now: new Date(NOW.getTime() + d * 86_400_000) }, { env: ENV, github: port });
    expect((await e.getRecState(reco.id))?.attentionReason).toBeNull();
  });

  it("site d'essai en échec sans page visée : bloque aussi, en automatique et en manuel", async () => {
    const site = await mkSite();
    const { fns, port } = makePort();
    for (const [pr, integrationState] of [[7, "BUILD_FAILED"], [8, "PREVIEW_FAILED"]] as const) {
      const reco = await mkReco(site.id, pr, { source: "IDEA", pageUrl: null, integrationState });
      expect(await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port })).toMatchObject({ ok: false, message: expect.stringMatching(/site d'essai/) });
    }
    expect((await run({ github: port })).processed).toBe(0);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
  });

  it("base en erreur pendant une fusion manuelle : refus « contrôle impossible, réessayez », sans exception ni détail technique", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, { source: "IDEA", pageUrl: "https://exemple.com/tarifs" });
    const { fns, port } = makePort();
    const spy = vi.spyOn(db.prisma.siteAudit, "findFirst").mockRejectedValue(new Error("SQLITE_BUSY: database is locked"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await f.mergeRecommendationNow(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
      expect(res).toMatchObject({ merged: false, code: "BLOQUE", message: expect.stringMatching(/Contrôle impossible.*réessayez/) });
      expect(JSON.stringify(res)).not.toContain("SQLITE");
    } finally {
      spy.mockRestore();
      log.mockRestore();
    }
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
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
      const res = await f.assessRecommendationMerge(reco.id, { origine: "HUMAN", now: NOW, env: ENV, github: port });
      return res.ok ? res.guardrails.map((g) => g.code) : res.code;
    };

    const down = await mkAlert("page_error", pageUrl);
    expect(await assess(down.id, "PREVIEW_READY")).toEqual([]);
    expect(await assess(down.id, null)).toEqual(["PREVIEW_MANQUANTE"]);
    expect(await assess("alerte-inconnue", "PREVIEW_READY")).toEqual(["PAGE_EN_ERREUR"]);

    const blocking = await mkAlert("new_blocking_issue", "canonical-to-noindex");
    expect(await assess(blocking.id, "PREVIEW_READY")).toEqual([]);
    await db.prisma.seoAlert.update({ where: { id: blocking.id }, data: { status: "RESOLVED" } });
    expect(await assess("alerte-inconnue", "PREVIEW_READY")).toEqual(["PAGE_EN_ERREUR"]);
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
