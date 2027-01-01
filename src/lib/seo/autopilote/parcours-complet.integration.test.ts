import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StepFn } from "./cycle";
import type { AutopilotGithub, MergeRefusalReason, WorkflowRunLive } from "./ports";
import type { CycleStep, PullRequestLive, StepOutcome } from "./types";

/**
 * Parcours complet de l'autopilote, de bout en bout : événement « relevé de positions terminé » -> passage du superviseur -> approbation
 * automatique -> run Claude -> PR -> vérification -> fusion -> déploiement -> contrôle en ligne -> DONE (ou retour arrière).
 *
 * Tout est réel (base SQLite temporaire, VRAIES étapes du cycle, vrai collecteur de positions sur des relevés minimaux), sauf les bords :
 * faux GitHub à état, faux `fetch` qui joue le site en ligne, et le relais (qui rend le run ISSUE puis le rapport du vérificateur). Aucune
 * attente réelle (l'horloge `now` avance à la main, un cycle à la fois) et aucun appel réseau, aucun envoi WhatsApp.
 */

vi.setConfig({ testTimeout: 60_000 });

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let ev: typeof import("./declencheurs");
let ap: typeof import("./approbation");
let vf: typeof import("./verificateur");
let fu: typeof import("./fusion");
let dep: typeof import("./deploiement");
let ctl: typeof import("./controle-en-ligne");
let rb: typeof import("./retour-arriere");
let cy: typeof import("./cycle");
let st: typeof import("./etat-reco");
let pol: typeof import("./politique");
let nt: typeof import("./notifications");
let types: typeof import("./types");
let exe: typeof import("../superviseur/executeurs/appliquer");
let retourRun: typeof import("../superviseur/executeurs/retour-run");
let prStatus: typeof import("../superviseur/pr-status");
let passage: typeof import("../superviseur/passage");
let positions: typeof import("../superviseur/collecteurs/positions");

// ── Environnement injecté (restauré à la fin) ────────────────

const ENV = {
  MC_SEO_AUTONOMY_ENABLED: "1",
  MC_SEO_AUTONOMY_MERGE_ENABLED: "1",
  GITHUB_MERGE_TOKEN: "jeton-factice-pour-les-tests",
  MC_CLAUDE_SUBSCRIPTION_READY: "1",
} as unknown as NodeJS.ProcessEnv;
const ENV_KEYS = Object.keys(ENV);
const savedEnv: Record<string, string | undefined> = {};

// ── Le site en ligne (faux fetch) ────────────────────────────

const REPO = "acme/exemple";
const DOMAIN = "127.0.0.1:4999"; // hôte local : le faux fetch répond, aucune connexion n'est jamais ouverte

interface WebPage {
  status: number;
  title: string | null;
  h1: string | null;
}
const freshWeb = (): Record<string, WebPage> => ({
  "/": { status: 200, title: "Accueil", h1: "Bienvenue" },
  "/page": { status: 200, title: "Page v1", h1: "Titre de la page" },
});
let web: Record<string, WebPage> = freshWeb();
let hits = 0;

const siteFetch: typeof fetch = async (input) => {
  hits += 1;
  const path = new URL(String(input)).pathname;
  const html = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
  if (path === "/sitemap.xml") return html(200, "<urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>");
  if (path === "/robots.txt") return html(200, "User-agent: *\nAllow: /\n");
  const page = web[path];
  if (!page) return html(404, "introuvable");
  if (page.status !== 200) return html(page.status, "erreur");
  return html(200, `<html><head>${page.title ? `<title>${page.title}</title>` : ""}</head><body>${page.h1 ? `<h1>${page.h1}</h1>` : ""}</body></html>`);
};

// ── Faux GitHub à état ───────────────────────────────────────

interface FakePr {
  number: number;
  state: "OPEN" | "CLOSED" | "MERGED";
  headSha: string;
  headRef: string;
  checks: PullRequestLive["checks"];
  files: string[];
  mergeSha: string | null;
  mergedAt: Date | null;
}

let shaCounter = 0;
const newSha = (): string => (0xabc000 + ++shaCounter).toString(16).padStart(40, "e");

function makeWorld() {
  const w = {
    now: new Date(0),
    prs: new Map<number, FakePr>(),
    runs: new Map<string, WorkflowRunLive[]>(),
    mergeCalls: [] as { number: number; sha: string }[],
    reverts: [] as { original: number; number: number; title: string; body: string }[],
    nextPr: 100,
    addPr(number: number, headRef: string, files: string[]): FakePr {
      const pr: FakePr = { number, state: "OPEN", headSha: newSha(), headRef, checks: "SUCCESS", files, mergeSha: null, mergedAt: null };
      w.prs.set(number, pr);
      return pr;
    },
    pr(number: number): FakePr {
      const pr = w.prs.get(number);
      if (!pr) throw new Error(`PR ${number} inconnue du faux GitHub`);
      return pr;
    },
  };

  const live = (pr: FakePr): PullRequestLive => ({
    number: pr.number,
    state: pr.state,
    draft: false,
    headSha: pr.headSha,
    baseRef: "master",
    mergeable: true,
    checks: pr.checks,
    changesRequested: false,
    headRef: pr.headRef,
    headRepoFullName: REPO,
    files: [...pr.files],
    changedLines: 10,
    specialFiles: [],
  });

  const github: AutopilotGithub = {
    getPullRequest: async (_repo, number) => {
      const pr = w.prs.get(number);
      return pr ? live(pr) : null;
    },
    mergePullRequest: async (_repo, number, opts) => {
      w.mergeCalls.push({ number, sha: opts.sha });
      const refuse = (reason: MergeRefusalReason, message: string) => ({ merged: false, commitSha: null, message, reason });
      const pr = w.prs.get(number);
      if (!pr || pr.state !== "OPEN") return refuse("REFUSED", "La pull request n'est plus ouverte.");
      if (opts.sha !== pr.headSha) return refuse("STALE_SHA", "Head branch was modified. Review and try the merge again.");
      pr.state = "MERGED";
      pr.mergeSha = newSha();
      pr.mergedAt = w.now;
      return { merged: true, commitSha: pr.mergeSha, message: "ok" };
    },
    getMergeInfo: async (_repo, number) => {
      const pr = w.prs.get(number);
      return pr && pr.state === "MERGED" ? { merged: true, commitSha: pr.mergeSha, mergedAt: pr.mergedAt } : { merged: false, commitSha: null, mergedAt: null };
    },
    listWorkflowRuns: async (_repo, opts) => w.runs.get(opts.sha) ?? [],
    getDefaultBranchHealth: async () => ({ healthy: true, detail: "Les derniers workflows sont sans échec." }),
    createRevertPullRequest: async (_repo, number, opts) => {
      const original = w.pr(number);
      const revertNumber = w.nextPr++;
      const pr = w.addPr(revertNumber, `claude/revert-${number}`, [...original.files]);
      pr.checks = "PENDING";
      w.reverts.push({ original: number, number: revertNumber, title: opts.title, body: opts.body });
      return { number: revertNumber, url: `https://github.com/${REPO}/pull/${revertNumber}`, headSha: pr.headSha };
    },
    closePullRequest: async (_repo, number) => {
      const pr = w.prs.get(number);
      if (pr && pr.state === "OPEN") pr.state = "CLOSED";
    },
    createFilePullRequest: async () => {
      throw new Error("createFilePullRequest ne doit pas être appelé");
    },
    getDefaultBranch: async () => "master",
    isCommitInBranch: async () => true,
    findOpenPullRequestsByHeadPrefix: async () => [],
  };

  return Object.assign(w, { github });
}

let w = makeWorld();

// ── Mise en place ────────────────────────────────────────────

beforeAll(async () => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    process.env[k] = ENV[k];
  }
  dir = mkdtempSync(join(tmpdir(), "mc-parcours-complet-"));
  // Prisma 7 sous Windows peut refuser une base SQLite inexistante dans un dossier temporaire.
  writeFileSync(join(dir, "parcours-complet.db"), "");
  const url = toUrl(join(dir, "parcours-complet.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  ev = await import("./declencheurs");
  ap = await import("./approbation");
  vf = await import("./verificateur");
  fu = await import("./fusion");
  dep = await import("./deploiement");
  ctl = await import("./controle-en-ligne");
  rb = await import("./retour-arriere");
  cy = await import("./cycle");
  st = await import("./etat-reco");
  pol = await import("./politique");
  nt = await import("./notifications");
  types = await import("./types");
  exe = await import("../superviseur/executeurs/appliquer");
  retourRun = await import("../superviseur/executeurs/retour-run");
  prStatus = await import("../superviseur/pr-status");
  passage = await import("../superviseur/passage");
  positions = await import("../superviseur/collecteurs/positions");
}, 120_000);

afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  web = freshWeb();
  hits = 0;
  w = makeWorld();
  seenEvents.clear();
  journal.length = 0;
  const p = db.prisma;
  await p.autopilotEvent.deleteMany();
  await p.autopilotRecState.deleteMany();
  await p.autopilotSiteState.deleteMany();
  await p.seoActionRun.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.claudeRun.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.seoSupervisorPass.deleteMany();
  await p.autopilotSitePolicy.deleteMany();
  await p.autopilotPolicy.deleteMany();
  await p.projectRepo.deleteMany();
  await p.project.deleteMany();
  await p.site.deleteMany();
});

// ── Horloge et cycle ─────────────────────────────────────────

const T0 = new Date("2026-10-31T08:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

const NEUTRAL: StepFn = () => Promise.resolve<StepOutcome>({ processed: 0, notes: [], errors: [] });

/**
 * Un cycle à l'instant `minutes` : les VRAIES étapes, avec le faux GitHub, le faux site et l'environnement injecté. `only` limite le cycle à
 * certaines étapes (les autres sont neutres) pour regarder l'état entre deux étapes. L'étape « reports » est toujours neutre (elle
 * écrirait des fichiers dans un dépôt). Sauf demande contraire, aucune étape ne doit signaler d'erreur.
 */
async function cycle(minutes: number, opts: { only?: CycleStep[]; expectErrors?: boolean } = {}) {
  const deps = { github: w.github, fetch: siteFetch, env: ENV, allowLocalSites: true };
  w.now = at(minutes);
  const real: Record<CycleStep, StepFn> = {
    events: (ctx) =>
      ev.runEventTriggers(ctx, {
        // Le passage du superviseur est le vrai, limité au collecteur « Positions » (lecture de la base, aucun service externe).
        runPass: (o) => passage.runSupervisorPass({ trigger: "EVENT", siteIds: o.siteIds, now: o.now, deps: { collectors: [positions.collectePositions] } }),
      }),
    approval: (ctx) =>
      ap.runAutoApproval(ctx, {
        // Comme la route « Appliquer », mais on attend la fin de l'exécution : le test reste déterministe.
        apply: async (id, now) => {
          const res = await exe.applyRecommendation(id, { now: () => now, origin: "AUTOPILOT" });
          await res.completion;
          return res;
        },
      }),
    "verification-start": (ctx) => vf.startVerifications(ctx, { github: w.github }),
    "verification-collect": (ctx) => vf.collectVerifications(ctx, { github: w.github }),
    merge: (ctx) => fu.runAutoMerge(ctx, deps),
    deploy: (ctx) => dep.runDeployWatch(ctx, deps),
    "post-deploy": (ctx) => ctl.runPostDeployChecks(ctx, deps),
    rollback: (ctx) => rb.runRollbacks(ctx, deps),
    reports: NEUTRAL,
  };
  const steps: Partial<Record<CycleStep, StepFn>> = {};
  for (const step of types.CYCLE_STEPS) steps[step] = !opts.only || opts.only.includes(step) ? real[step] : NEUTRAL;
  steps.reports = NEUTRAL;
  const res = await cy.runAutopilotCycle({ now: w.now, steps });
  if (!opts.expectErrors) expect(res.steps.flatMap((s) => s.errors)).toEqual([]);
  await collectJournal();
  return res;
}
const stepOf = (res: Awaited<ReturnType<typeof cycle>>, name: CycleStep) => res.steps.find((s) => s.step === name) as NonNullable<(typeof res.steps)[number]>;

// ── Journal : événements apparus cycle après cycle ───────────

const seenEvents = new Set<string>();
/** Types des événements apparus à chaque cycle (rangés par ordre alphabétique dans un cycle : deux événements du même instant n'ont pas d'ordre garanti). */
const journal: string[][] = [];

async function collectJournal(): Promise<string[]> {
  const rows = await db.prisma.autopilotEvent.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const fresh = rows.filter((r) => !seenEvents.has(r.id));
  for (const r of fresh) seenEvents.add(r.id);
  const types = fresh.map((r) => r.type).sort();
  if (types.length) journal.push(types);
  return types;
}
const events = (type?: string, recommendationId?: string) =>
  db.prisma.autopilotEvent.findMany({ where: { ...(type ? { type } : {}), ...(recommendationId ? { recommendationId } : {}) }, orderBy: { createdAt: "asc" } });

// ── Données ──────────────────────────────────────────────────

/** Site relié à son dépôt, avec un mot-clé suivi dont la position sort du top 10 entre deux semaines : de quoi produire une recommandation CODE. */
async function seed() {
  const site = await db.prisma.site.create({ data: { name: "Site exemple", domain: DOMAIN, scopeValue: "scope-exemple" } });
  const project = await db.prisma.project.create({ data: { name: "Projet exemple" } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: REPO, siteId: site.id, defaultBranch: "master" } });
  const kw = await db.prisma.seoKeyword.create({
    data: { siteId: site.id, seoSiteId: site.id, siteDomain: DOMAIN, query: "agence seo abidjan", status: "TRACKED", page: "/page" },
  });
  const check = (weekStart: string, checkedAt: string, position: number, device = "mobile") =>
    db.prisma.seoRankCheck.create({
      data: { siteId: site.id, keywordId: kw.id, device, locationCode: 2384, languageCode: "fr", weekStart, checkedAt: new Date(checkedAt), position, url: `https://${DOMAIN}/page` },
    });
  await check("2026-10-19", "2026-10-19T06:00:00.000Z", 6);
  await check("2026-10-26", "2026-10-26T06:00:00.000Z", 14); // sort du top 10
  // L'autre appareil montre la même sortie : sans ce second relevé, la recommandation serait une action à faire soi-même.
  await check("2026-10-19", "2026-10-19T05:00:00.000Z", 5, "desktop");
  await check("2026-10-26", "2026-10-26T05:00:00.000Z", 13, "desktop");
  return site;
}

const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;
const onlyRec = async () => {
  const all = await db.prisma.seoRecommendation.findMany();
  expect(all).toHaveLength(1);
  return all[0] as (typeof all)[number];
};
const pausedAt = async (siteId: string) => (await db.prisma.autopilotSitePolicy.findUnique({ where: { siteId } }))?.pausedAt ?? null;
const okRun = (id = 1): WorkflowRunLive => ({ id, name: "Deploy", path: ".github/workflows/deploy.yml", status: "COMPLETED", conclusion: "SUCCESS", url: `https://github.com/${REPO}/actions/runs/${id}` });

const PR_NUMBER = 7;
const BRANCH = "claude/issue-12";
const PR_URL = `https://github.com/${REPO}/pull/${PR_NUMBER}`;

/**
 * Conduit le parcours nominal jusqu'à DEPLOYING, un cycle à la fois, en vérifiant l'état à chaque étape. Renvoie ce dont les scénarios ont
 * besoin ensuite. Le déploiement n'est pas encore suivi à la sortie (le workflow n'a pas fini).
 */
async function runUntilMerged() {
  const site = await seed();
  const policy = await pol.loadEffectivePolicy(site.id);
  expect(policy).toMatchObject({ active: true, mergeActive: true, inactiveReason: null, mergeInactiveReason: null });

  // 1. Relevé de positions terminé -> passage du superviseur -> recommandation CODE (source POSITIONS, jamais approuvée automatiquement).
  const c1 = await cycle(0, { only: ["events"] });
  expect(stepOf(c1, "events")).toMatchObject({ processed: 1 });
  const detected = await onlyRec();
  expect(detected).toMatchObject({ kind: "CODE", source: "POSITIONS", priority: "HIGH", status: "PROPOSED" });
  // Chemin heureux : la même recommandation devient approuvable (source AUDIT) pour suivre le reste du parcours. Le refus POSITIONS
  // est couvert par approbation.integration.test.ts.
  const audit = await db.prisma.siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "MANUAL", finishedAt: at(0) } });
  await db.prisma.autopilotSiteState.update({ where: { siteId: site.id }, data: { lastAuditId: audit.id } });
  const auditPage = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: `https://${DOMAIN}/page`, statusCode: 200 } });
  await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: auditPage.id, checkId: "title-missing", severity: "ERROR" } });
  await db.prisma.seoRecommendation.update({ where: { id: detected.id }, data: { source: "AUDIT", sourceRef: "title-missing" } });
  const qualifiedSha = "a".repeat(40);
  await db.prisma.seoSiteReadiness.create({ data: { siteId: site.id, checkedAt: at(0), technology: "NEXTJS", headSha: qualifiedSha, chainSha: qualifiedSha, chainVerifiedAt: at(0), blockers: "[]", connections: '{"gsc":true}' } });
  await db.prisma.seoCapability.create({ data: { siteId: site.id, capability: "CODE", enabled: true } });
  // Approbation automatique -> run ISSUE.
  const c1b = await cycle(0, { only: ["approval"] });
  expect(stepOf(c1b, "approval")).toMatchObject({ processed: 1 });
  const reco = await onlyRec();
  // HIGH : la sortie du top 10 est confirmée par l'autre appareil.
  expect(reco).toMatchObject({ siteId: site.id, kind: "CODE", source: "AUDIT", priority: "HIGH", status: "IN_PROGRESS" });
  expect(await st.getRecState(reco.id)).toMatchObject({ approvedBy: "AUTOPILOT", approvalRule: "POLICY_MATCH", attentionReason: null });
  const issueRun = await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: reco.claudeRunId as string } });
  expect(issueRun).toMatchObject({ kind: "ISSUE", status: "QUEUED", repo: REPO, auto: true, prUrl: null });
  expect(await db.prisma.autopilotSiteState.findUnique({ where: { siteId: site.id } })).toMatchObject({ lastRankWeek: "2026-10-26" });
  expect(journal).toEqual([["EVENT_DETECTED", "PASS_TRIGGERED"], ["AUTO_APPROVED"]]);

  // 2. Fin du run (le relais) avec une PR ouverte, puis suivi de la PR : PR_OPEN -> INTEGRATED -> READY_TO_MERGE.
  const pr = w.addPr(PR_NUMBER, BRANCH, ["src/app/page.tsx"]);
  await db.prisma.claudeRun.update({
    where: { id: issueRun.id },
    data: { status: "SUCCESS", issueNumber: 12, branch: BRANCH, prUrl: PR_URL, costUsd: 0.8, startedAt: at(1), finishedAt: at(2) },
  });
  await retourRun.onClaudeRunFinished(issueRun.id, { now: () => at(2) });
  expect(await statusOf(reco.id)).toBe("PR_OPEN");
  expect(await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).toMatchObject({ prUrl: PR_URL, prNumber: PR_NUMBER, prState: "OPEN" });
  const snapshot = await prStatus.applyPrSnapshot(
    {
      version: 1,
      pullRequests: [
        {
          repo: REPO,
          number: PR_NUMBER,
          url: PR_URL,
          branch: BRANCH,
          state: "OPEN",
          ci: { state: "SUCCESS", pending: 0, failedChecks: [] },
          hasConflicts: false,
          reviews: { decision: "NONE" },
          runId: issueRun.id,
          issueNumber: 12,
          status: "READY_TO_MERGE",
        },
      ],
      integrations: [{ repo: REPO, branch: "integration/test", verdict: "READY_TO_MERGE", pullRequests: [PR_NUMBER] }],
    },
    { now: () => at(2) },
  );
  expect(snapshot).toMatchObject({ ok: true, matched: 1 });
  expect(snapshot.errors).toBeUndefined();
  expect(await statusOf(reco.id)).toBe("READY_TO_MERGE");

  // 3. Vérification lancée (run PR_REVIEW sur le commit exact), rien d'autre ne bouge.
  const c2 = await cycle(3);
  expect(stepOf(c2, "verification-start")).toMatchObject({ processed: 1 });
  expect(stepOf(c2, "merge").processed).toBe(0);
  expect(await statusOf(reco.id)).toBe("VERIFYING");
  const verifying = await st.getRecState(reco.id);
  expect(verifying).toMatchObject({ verifyState: "RUNNING", verifiedHeadSha: pr.headSha, verifyAttempts: 1 });
  const reviewRun = await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: verifying?.verifyRunId as string } });
  expect(reviewRun).toMatchObject({ kind: "PR_REVIEW", status: "QUEUED", auto: true, prNumber: PR_NUMBER, repo: REPO });
  expect(JSON.parse(reviewRun.body as string)).toMatchObject({ headSha: pr.headSha });
  expect(w.mergeCalls).toHaveLength(0);
  await cycle(4); // tant que le relais n'a rien rendu : rien ne change
  expect(await statusOf(reco.id)).toBe("VERIFYING");

  // 4. Verdict OK rendu par le relais sur le commit exact : la recommandation redevient « prête », la fusion n'a pas encore eu lieu.
  await db.prisma.claudeRun.update({
    where: { id: reviewRun.id },
    data: {
      status: "SUCCESS",
      costUsd: 0.4,
      startedAt: at(4),
      finishedAt: at(5),
      report: JSON.stringify({
        verdict: "OK",
        summary: "La modification reste dans son périmètre et n'affirme rien que les sources du site ne contiennent.",
        reasons: [],
        claims: [{ text: "Le cabinet intervient à Abidjan.", source: "base/docs/knowledge.md:12" }],
      }),
    },
  });
  await cycle(6, { only: ["verification-collect"] });
  expect(await statusOf(reco.id)).toBe("READY_TO_MERGE");
  expect(await st.getRecState(reco.id)).toMatchObject({ verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: pr.headSha, attentionReason: null });
  expect(w.mergeCalls).toHaveLength(0);

  // 5. Fusion épinglée sur le commit vérifié, puis suivi du déploiement.
  const c3 = await cycle(7);
  expect(stepOf(c3, "merge")).toMatchObject({ processed: 1 });
  expect(w.mergeCalls).toEqual([{ number: PR_NUMBER, sha: pr.headSha }]);
  expect(await statusOf(reco.id)).toBe("DEPLOYING");
  expect(pr.state).toBe("MERGED");
  expect(await st.getRecState(reco.id)).toMatchObject({
    mergedBy: "AUTOPILOT",
    mergedAt: at(7),
    mergeCommitSha: pr.mergeSha,
    deployState: "WAITING",
    postDeployState: "PENDING",
    attentionReason: null,
  });
  expect((await st.getRecState(reco.id))?.baselineSnapshot?.pages.find((p) => p.url.endsWith("/page"))?.title).toBe("Page v1");
  return { site, reco, pr };
}

// ── Scénarios ────────────────────────────────────────────────

describe("parcours complet de l'autopilote : du relevé de positions à la mise en ligne", () => {
  it("1. nominal : relevé -> recommandation CODE -> run -> PR -> vérification OK -> fusion -> déploiement -> contrôle en ligne -> DONE", async () => {
    const { site, reco, pr } = await runUntilMerged();

    // La nouvelle version est en ligne ; le workflow de déploiement réussit.
    web["/page"] = { status: 200, title: "Page v2", h1: "Titre de la page" };
    w.runs.set(pr.mergeSha as string, [okRun(1)]);
    await cycle(8);
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "SUCCEEDED", deployFinishedAt: at(8), postDeployState: "PENDING" });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // Pause de stabilisation (60 s) : aucune requête au site avant.
    const hitsBefore = hits;
    await cycle(8.5);
    expect(hits).toBe(hitsBefore);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // Contrôle en ligne réussi.
    await cycle(10);
    expect(await statusOf(reco.id)).toBe("DONE");
    const state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PASSED", postDeployAt: at(10), attentionReason: null, rollbackState: null });
    expect(state?.postDeployResult?.ok).toBe(true);

    // Journal : les types attendus, dans l'ordre des cycles.
    const typesInOrder = journal.flat();
    const firstOf = (type: string) => typesInOrder.indexOf(type);
    for (const type of ["EVENT_DETECTED", "PASS_TRIGGERED", "AUTO_APPROVED", "VERIFY_STARTED", "VERIFY_OK", "MERGED", "DEPLOY_OK", "POSTCHECK_OK"]) {
      expect(typesInOrder.filter((t) => t === type), type).toHaveLength(1);
    }
    expect(firstOf("AUTO_APPROVED")).toBeLessThan(firstOf("VERIFY_STARTED"));
    expect(firstOf("VERIFY_STARTED")).toBeLessThan(firstOf("VERIFY_OK"));
    expect(firstOf("VERIFY_OK")).toBeLessThan(firstOf("MERGED"));
    expect(firstOf("MERGED")).toBeLessThan(firstOf("DEPLOY_OK"));
    expect(firstOf("DEPLOY_OK")).toBeLessThan(firstOf("POSTCHECK_OK"));
    // Tout ce que le journal contient est attendu (ni refus, ni attente, ni alerte, ni suspension).
    const allowed = new Set(["EVENT_DETECTED", "PASS_TRIGGERED", "AUTO_APPROVED", "VERIFY_STARTED", "VERIFY_OK", "MERGED", "DEPLOY_WATCH_STARTED", "DEPLOY_OK", "POSTCHECK_OK"]);
    expect(typesInOrder.filter((t) => !allowed.has(t))).toEqual([]);
    const rows = await events();
    expect(rows.every((e) => e.severity === "INFO")).toBe(true);
    expect((await events("VERIFY_OK", reco.id))[0]?.costUsd).toBe(0.4);

    // Aucune alerte, aucune attente, aucune suspension, aucun retour arrière.
    expect(await pausedAt(site.id)).toBeNull();
    expect(await st.listAttention()).toEqual([]);
    expect(w.reverts).toHaveLength(0);
    const alerts = await nt.collectAutopilotAlerts({ alertAutopilot: true, autopilotWeekly: false }, { now: at(11), since: T0, appUrl: "https://dashboard.exemple.test" });
    expect(alerts).toEqual([]);

    // Idempotence : de nouveaux cycles ne changent plus rien et ne touchent ni GitHub ni le site.
    const countBefore = await db.prisma.autopilotEvent.count();
    const hitsAfter = hits;
    for (const minute of [20, 40, 90]) {
      const c = await cycle(minute);
      expect(c.steps.reduce((sum, s) => sum + s.processed, 0)).toBe(0);
    }
    expect(await db.prisma.autopilotEvent.count()).toBe(countBefore);
    expect(hits).toBe(hitsAfter);
    expect(w.mergeCalls).toHaveLength(1);
    expect(await db.prisma.seoRecommendation.count()).toBe(1);
  });

  it("2. contrôle en ligne en échec (page en 500) : retour arrière automatique, site suspendu, alerte WhatsApp enregistrée", async () => {
    const { site, reco, pr } = await runUntilMerged();

    // Le déploiement réussit, mais la page modifiée répond 500.
    web["/page"] = { status: 500, title: null, h1: null };
    w.runs.set(pr.mergeSha as string, [okRun(1)]);
    await cycle(8);
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "SUCCEEDED", postDeployState: "PENDING" });

    // Trois contrôles espacés (0, 2 et 5 minutes après le premier) : les deux premiers ne sont pas finaux.
    await cycle(10);
    let state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PENDING", postDeployAt: at(10), attentionReason: null });
    expect(state?.postDeployResult?.ok).toBe(false);
    expect(w.reverts).toHaveLength(0);
    expect(await events("POSTCHECK_FAILED")).toHaveLength(0);
    await cycle(12.2);
    expect(w.reverts).toHaveLength(0);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // Troisième contrôle : échec confirmé, PR d'annulation ouverte par le port, site suspendu, attention levée pour l'utilisateur.
    await cycle(15.5);
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "FAILED", rollbackState: "PR_OPEN", rollbackPrNumber: 100, attentionReason: "POSTCHECK_FAILED" });
    expect(state?.postDeployResult?.findings.filter((f) => !f.ok).map((f) => f.check)).toContain("PAGE_5XX");
    expect(w.reverts).toHaveLength(1);
    expect(w.reverts[0]).toMatchObject({ original: PR_NUMBER, number: 100 });
    expect(w.reverts[0]?.title).toContain("Annulation automatique");
    expect(w.reverts[0]?.body).toContain("contrôle après mise en ligne a échoué");
    expect(w.pr(100).files).toEqual(pr.files);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect(await pausedAt(site.id)).toEqual(at(15.5));
    expect(await events("POSTCHECK_FAILED")).toHaveLength(1);
    expect(await events("ROLLBACK_STARTED")).toHaveLength(1);
    expect(await events("SITE_PAUSED")).toHaveLength(1);
    expect((await events("POSTCHECK_FAILED"))[0]?.severity).not.toBe("INFO");

    // L'alerte WhatsApp du moteur d'alertes est construite (aucun envoi : ce sont les messages en attente qui sont lus).
    const appUrl = "https://dashboard.exemple.test";
    const failedAlerts = await nt.collectAutopilotAlerts({ alertAutopilot: true, autopilotWeekly: false }, { now: at(16), since: at(15), appUrl });
    expect(failedAlerts).toHaveLength(1);
    expect(failedAlerts[0]).toMatchObject({ kind: "seo-autopilot" });
    expect(failedAlerts[0]?.key).toBe(nt.attentionAlertKey({ recommendationId: reco.id, reason: "POSTCHECK_FAILED", at: at(15.5) }));
    expect(failedAlerts[0]?.text).toContain(types.ATTENTION_REASON_LABELS.POSTCHECK_FAILED);
    expect(failedAlerts[0]?.text).toContain("Site exemple");

    // CI de l'annulation en attente : on attend, rien ne se duplique, rien d'autre n'est fusionné.
    await cycle(16);
    await cycle(17);
    expect(w.mergeCalls.map((c) => c.number)).toEqual([PR_NUMBER]);
    expect(w.reverts).toHaveLength(1);

    // CI verte : l'annulation est fusionnée seule, épinglée sur son propre commit.
    w.pr(100).checks = "SUCCESS";
    await cycle(18);
    expect(w.mergeCalls).toEqual([
      { number: PR_NUMBER, sha: pr.headSha },
      { number: 100, sha: w.pr(100).headSha },
    ]);
    expect((await st.getRecState(reco.id))?.rollbackState).toBe("MERGED");
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // Déploiement de l'annulation réussi : la recommandation est ROLLED_BACK (et non FAILED), le site reste suspendu.
    w.runs.set(w.pr(100).mergeSha as string, [okRun(50)]);
    await cycle(20);
    expect(await statusOf(reco.id)).toBe("ROLLED_BACK");
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "DONE", attentionReason: "ROLLED_BACK" });
    expect(await events("ROLLBACK_DONE")).toHaveLength(1);
    expect(await pausedAt(site.id)).toEqual(at(15.5));
    expect(await events("SITE_PAUSED")).toHaveLength(1);
    const pauseRow = await db.prisma.autopilotSitePolicy.findUniqueOrThrow({ where: { siteId: site.id } });
    expect(pauseRow.pauseReason).toBeTruthy();
    expect((await pol.loadEffectivePolicy(site.id)).mergeInactiveReason).toBe("SITE_PAUSED");

    // Nouvelle alerte WhatsApp : « Modification annulée après sa mise en ligne », avec sa propre clé de dédoublonnage.
    const rolledAlerts = await nt.collectAutopilotAlerts({ alertAutopilot: true, autopilotWeekly: false }, { now: at(21), since: at(19), appUrl });
    expect(rolledAlerts).toHaveLength(1);
    expect(rolledAlerts[0]?.key).toBe(nt.attentionAlertKey({ recommendationId: reco.id, reason: "ROLLED_BACK", at: at(20) }));
    expect(rolledAlerts[0]?.text).toContain(types.ATTENTION_REASON_LABELS.ROLLED_BACK);
    expect(rolledAlerts[0]?.key).not.toBe(failedAlerts[0]?.key);

    // Journal : la suite attendue après la fusion, dans l'ordre.
    const typesInOrder = journal.flat();
    const indexOf = (type: string) => typesInOrder.indexOf(type);
    expect(indexOf("MERGED")).toBeLessThan(indexOf("DEPLOY_OK"));
    expect(indexOf("DEPLOY_OK")).toBeLessThan(indexOf("POSTCHECK_FAILED"));
    expect(indexOf("POSTCHECK_FAILED")).toBeLessThan(indexOf("ROLLBACK_STARTED"));
    expect(indexOf("ROLLBACK_STARTED")).toBeLessThan(indexOf("ROLLBACK_DONE"));
    expect(typesInOrder).not.toContain("POSTCHECK_OK");
    expect(typesInOrder).not.toContain("ROLLBACK_FAILED");

    // Une nouvelle recommandation prête sur ce site n'est plus fusionnée (site suspendu) ; plus aucune seconde annulation.
    const before = JSON.stringify({ events: (await events()).map((e) => e.id), reverts: w.reverts.length, merges: w.mergeCalls.length });
    for (const minute of [30, 60, 120]) await cycle(minute);
    expect(w.mergeCalls.map((c) => c.number)).toEqual([PR_NUMBER, 100]);
    expect(w.reverts).toHaveLength(1);
    expect(JSON.stringify({ events: (await events()).map((e) => e.id), reverts: w.reverts.length, merges: w.mergeCalls.length })).toBe(before);
    expect(await events("ROLLBACK_STARTED")).toHaveLength(1);
  });
});
