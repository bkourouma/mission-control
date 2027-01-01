import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotGithub, MergeRefusalReason, WorkflowRunLive } from "./ports";
import type { CycleStep, PullRequestLive, StepOutcome } from "./types";

/**
 * Parcours complet de la fusion automatique : les VRAIES étapes (fusion, déploiement, contrôle en ligne, retour arrière) enchaînées par
 * `runAutopilotCycle`, sur une vraie base SQLite temporaire, avec un faux GitHub à état et un serveur HTTP local qui joue le site en ligne.
 * Aucune attente réelle : l'horloge (`now`) est avancée à la main d'un cycle à l'autre. Aucun appel réseau hors de 127.0.0.1.
 */

// Mini-appariement des motifs de chemins protégés (l'implémentation réelle vit dans un autre chantier).
vi.mock("./chemins-proteges", () => {
  const toRegex = (glob: string): RegExp => {
    let out = "";
    for (let i = 0; i < glob.length; i += 1) {
      const c = glob[i] as string;
      if (c === "*" && glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else if (c === "*") out += "[^/]*";
      else if (c === "?") out += "[^/]";
      else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
    return new RegExp(`^${out}$`, "i");
  };
  const matchesGlob = (path: string, pattern: string): boolean => toRegex(pattern).test(path);
  const findProtectedPathViolations = (files: readonly string[], patterns: readonly string[]): string[] =>
    files.filter((f) => patterns.some((p) => matchesGlob(f, p)));
  return { findProtectedPathViolations, matchesGlob };
});

vi.setConfig({ testTimeout: 60_000 });

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let cy: typeof import("./cycle");
let fu: typeof import("./fusion");
let dep: typeof import("./deploiement");
let ctl: typeof import("./controle-en-ligne");
let rb: typeof import("./retour-arriere");
let st: typeof import("./etat-reco");
let pol: typeof import("./politique");

// ── Le site en ligne (serveur HTTP local) ────────────────────

interface WebPage {
  status: number;
  title: string | null;
  h1: string | null;
  noindex: boolean;
}
const freshWeb = (): Record<string, WebPage> => ({
  "/": { status: 200, title: "Accueil", h1: "Bienvenue", noindex: false },
  "/page": { status: 200, title: "Page v1", h1: "Titre de la page", noindex: false },
});

let server: Server;
let domain = "";
let hits = 0;
let web: Record<string, WebPage> = freshWeb();

/** Le contrôle de fusion prend l'instantané de référence en `https://` : on le réoriente vers le serveur local en `http://`. */
const localFetch: typeof fetch = (input, init) => fetch(String(input).replace(/^https:\/\/127\.0\.0\.1/, "http://127.0.0.1"), init);

// ── Faux GitHub à état ───────────────────────────────────────

interface FakePr {
  number: number;
  state: "OPEN" | "CLOSED" | "MERGED";
  headSha: string;
  checks: PullRequestLive["checks"];
  mergeable: boolean | null;
  draft: boolean;
  files: string[];
  mergeSha: string | null;
  mergedAt: Date | null;
}

type NextMerge = "throw" | "merge-then-throw" | null;

let shaCounter = 0;
const newSha = (): string => (0xabc000 + ++shaCounter).toString(16).padStart(40, "e");

function makeWorld() {
  const w = {
    now: new Date(0),
    prs: new Map<number, FakePr>(),
    runs: new Map<string, WorkflowRunLive[]>(),
    /** Exécutions renvoyées pour n'importe quel commit sans liste propre (pour tenter une surveillance qui ne doit pas avoir lieu). */
    anyRuns: null as WorkflowRunLive[] | null,
    health: { healthy: true, detail: "Les derniers workflows sont sans échec." },
    mergeCalls: [] as { number: number; sha: string }[],
    workflowCalls: [] as string[],
    reverts: [] as { original: number; number: number; title: string; body: string }[],
    closed: [] as number[],
    nextMerge: null as NextMerge,
    beforeMerge: null as ((number: number) => Promise<void> | void) | null,
    nextPr: 100,
    revertFiles: null as string[] | null,
    addPr(number: number, files: string[] = ["src/app/page.tsx"]): FakePr {
      const pr: FakePr = { number, state: "OPEN", headSha: newSha(), checks: "SUCCESS", mergeable: true, draft: false, files, mergeSha: null, mergedAt: null };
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
    draft: pr.draft,
    headSha: pr.headSha,
    baseRef: "master",
    mergeable: pr.mergeable,
    checks: pr.checks,
    changesRequested: false,
    headRef: "claude/seo-test",
    headRepoFullName: "acme/exemple",
    files: [...pr.files],
    specialFiles: [],
  });

  const doMerge = (pr: FakePr) => {
    pr.state = "MERGED";
    pr.mergeSha = newSha();
    pr.mergedAt = w.now;
  };

  const github: AutopilotGithub = {
    getPullRequest: async (_repo, number) => {
      const pr = w.prs.get(number);
      return pr ? live(pr) : null;
    },
    mergePullRequest: async (_repo, number, opts) => {
      w.mergeCalls.push({ number, sha: opts.sha });
      if (w.beforeMerge) await w.beforeMerge(number);
      const mode = w.nextMerge;
      w.nextMerge = null;
      if (mode === "throw") throw new Error("connexion perdue avant la réponse de GitHub");
      const refuse = (reason: MergeRefusalReason, message: string) => ({ merged: false, commitSha: null, message, reason });
      const pr = w.prs.get(number);
      if (!pr || pr.state !== "OPEN") return refuse("REFUSED", "La pull request n'est plus ouverte.");
      if (opts.sha !== pr.headSha) return refuse("STALE_SHA", "Head branch was modified. Review and try the merge again.");
      doMerge(pr);
      if (mode === "merge-then-throw") throw new Error("connexion perdue après la fusion");
      return { merged: true, commitSha: pr.mergeSha, message: "ok" };
    },
    getMergeInfo: async (_repo, number) => {
      const pr = w.prs.get(number);
      return pr && pr.state === "MERGED" ? { merged: true, commitSha: pr.mergeSha, mergedAt: pr.mergedAt } : { merged: false, commitSha: null, mergedAt: null };
    },
    listWorkflowRuns: async (_repo, opts) => {
      w.workflowCalls.push(opts.sha);
      return w.runs.get(opts.sha) ?? w.anyRuns ?? [];
    },
    getDefaultBranchHealth: async () => w.health,
    createRevertPullRequest: async (_repo, number, opts) => {
      const original = w.pr(number);
      const revertNumber = w.nextPr++;
      const pr = w.addPr(revertNumber, w.revertFiles ?? [...original.files]);
      pr.checks = "PENDING";
      w.reverts.push({ original: number, number: revertNumber, title: opts.title, body: opts.body });
      return { number: revertNumber, url: `https://github.com/acme/exemple/pull/${revertNumber}`, headSha: pr.headSha };
    },
    closePullRequest: async (_repo, number) => {
      w.closed.push(number);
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
  dir = mkdtempSync(join(tmpdir(), "mc-parcours-"));
  const url = toUrl(join(dir, "parcours.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  cy = await import("./cycle");
  fu = await import("./fusion");
  dep = await import("./deploiement");
  ctl = await import("./controle-en-ligne");
  rb = await import("./retour-arriere");
  st = await import("./etat-reco");
  pol = await import("./politique");

  server = createServer((req, res) => {
    hits += 1;
    const path = (req.url ?? "/").split("?")[0] as string;
    if (path === "/sitemap.xml") {
      res.end("<urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>");
    } else if (path === "/robots.txt") {
      res.end("User-agent: *\nAllow: /\n");
    } else if (web[path]) {
      const page = web[path] as WebPage;
      res.statusCode = page.status;
      if (page.status !== 200) {
        res.end("erreur");
        return;
      }
      const head = `${page.title ? `<title>${page.title}</title>` : ""}${page.noindex ? '<meta name="robots" content="noindex">' : ""}`;
      res.end(`<html><head>${head}</head><body>${page.h1 ? `<h1>${page.h1}</h1>` : ""}</body></html>`);
    } else {
      res.statusCode = 404;
      res.end("introuvable");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  domain = `127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  web = freshWeb();
  hits = 0;
  w = makeWorld();
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.autopilotRecState.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.autopilotSitePolicy.deleteMany();
  await db.prisma.autopilotPolicy.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const T0 = new Date("2026-10-31T08:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const ENV = { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "true", GITHUB_MERGE_TOKEN: "jeton-de-test" } as unknown as NodeJS.ProcessEnv;
// Variable absente : hors test elle vaut « actif » ; l'environnement simulé doit donc se déclarer « test » pour que l'absence désactive.
const ENV_MERGE_ABSENT = { NODE_ENV: "test", MC_SEO_AUTONOMY_ENABLED: "true", GITHUB_MERGE_TOKEN: "jeton-de-test" } as unknown as NodeJS.ProcessEnv;
const ENV_MERGE_FALSE = { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "false", GITHUB_MERGE_TOKEN: "jeton-de-test" } as unknown as NodeJS.ProcessEnv;
const ENV_NO_TOKEN = { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "true" } as unknown as NodeJS.ProcessEnv;

const NEUTRAL = (): Promise<StepOutcome> => Promise.resolve({ processed: 0, notes: [], errors: [] });

/** Un cycle complet : les quatre vraies étapes du parcours, les autres neutres. Sauf demande contraire, aucune étape ne doit signaler d'erreur. */
async function cycle(minutes: number, opts: { env?: NodeJS.ProcessEnv; expectErrors?: boolean } = {}) {
  const deps = { github: w.github, fetch: localFetch, env: opts.env ?? ENV, allowLocalSites: true };
  w.now = at(minutes);
  const steps: Partial<Record<CycleStep, (ctx: { now: Date }) => Promise<StepOutcome>>> = {
    events: NEUTRAL,
    approval: NEUTRAL,
    "verification-start": NEUTRAL,
    "verification-collect": NEUTRAL,
    reports: NEUTRAL,
    merge: (ctx) => fu.runAutoMerge(ctx, deps),
    deploy: (ctx) => dep.runDeployWatch(ctx, deps),
    "post-deploy": (ctx) => ctl.runPostDeployChecks(ctx, deps),
    rollback: (ctx) => rb.runRollbacks(ctx, deps),
  };
  const res = await cy.runAutopilotCycle({ now: w.now, steps, loadPolicy: async () => ({ enabled: true }) });
  if (!opts.expectErrors) expect(res.steps.flatMap((s) => s.errors)).toEqual([]);
  return res;
}
const stepOf = (res: Awaited<ReturnType<typeof cycle>>, name: CycleStep) => res.steps.find((s) => s.step === name) as NonNullable<(typeof res.steps)[number]>;

let n = 0;
async function mkSite() {
  n += 1;
  const site = await db.prisma.site.create({ data: { name: `Site ${n}`, domain, scopeValue: `scope${n}` } });
  const project = await db.prisma.project.create({ data: { name: `Projet ${n}` } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "acme/exemple", siteId: site.id, defaultBranch: "master" } });
  return site;
}

/** Recommandation CODE prête à fusionner, verdict OK pour la tête actuelle de la PR (qui doit exister dans le faux GitHub). */
async function mkReco(siteId: string, prNumber: number, extra: Record<string, unknown> = {}) {
  n += 1;
  const pr = w.prs.get(prNumber) ?? w.addPr(prNumber);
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
      pageUrl: "/page",
      createdAt: new Date(T0.getTime() - 3_600_000 + n * 1000),
      ...extra,
    },
  });
  await st.patchRecState(reco.id, { verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: pr.headSha });
  return reco;
}

const okRun = (id = 1): WorkflowRunLive => ({ id, name: "Deploy", path: ".github/workflows/deploy.yml", status: "COMPLETED", conclusion: "SUCCESS", url: `https://github.com/acme/exemple/actions/runs/${id}` });
const failedRun = (id = 2): WorkflowRunLive => ({ ...okRun(id), conclusion: "FAILURE" });
const runningRun = (id = 3): WorkflowRunLive => ({ ...okRun(id), status: "IN_PROGRESS", conclusion: null });
const queuedRun = (id = 4): WorkflowRunLive => ({ ...okRun(id), status: "QUEUED", conclusion: null });

const mergeShaOf = (prNumber: number): string => w.pr(prNumber).mergeSha as string;
const setRuns = (prNumber: number, runs: WorkflowRunLive[]) => w.runs.set(mergeShaOf(prNumber), runs);
const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;
const events = (type?: string, recommendationId?: string) =>
  db.prisma.autopilotEvent.findMany({ where: { ...(type ? { type } : {}), ...(recommendationId ? { recommendationId } : {}) }, orderBy: { createdAt: "asc" } });
const pausedAt = async (siteId: string) => (await db.prisma.autopilotSitePolicy.findUnique({ where: { siteId } }))?.pausedAt ?? null;
const mergedPrs = () => w.mergeCalls.map((c) => c.number);

/** Photographie de tout ce qui peut changer : recommandations, états, journal, appels au faux GitHub. */
async function snapshot() {
  return JSON.stringify({
    recs: await db.prisma.seoRecommendation.findMany({ orderBy: { id: "asc" } }),
    states: await db.prisma.autopilotRecState.findMany({ orderBy: { recommendationId: "asc" } }),
    events: (await events()).map((e) => e.id),
    pauses: await db.prisma.autopilotSitePolicy.findMany(),
    mergeCalls: w.mergeCalls.length,
    reverts: w.reverts.length,
  });
}

/** Conduit un retour arrière déjà commencé (PR d'annulation ouverte) jusqu'à ROLLED_BACK. Renvoie l'instant du dernier cycle. */
async function finishRollback(originalPr: number, fromMinutes: number): Promise<number> {
  const revert = w.reverts.find((r) => r.original === originalPr) as { number: number };
  w.pr(revert.number).checks = "SUCCESS";
  await cycle(fromMinutes + 1); // fusion de l'annulation
  expect(w.pr(revert.number).state).toBe("MERGED");
  w.runs.set(mergeShaOf(revert.number), [okRun(50)]);
  await cycle(fromMinutes + 3); // déploiement de l'annulation réussi
  return fromMinutes + 3;
}

// ── Scénarios ────────────────────────────────────────────────

describe("parcours de fusion : cycles enchaînés", () => {
  it("1. parcours nominal : fusion, déploiement, pause, contrôle en ligne, DONE, puis plus rien ne bouge", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    let seen: { baselineTitle: string | null | undefined; mergedBy: string | null; commit: string | null; status: string; hits: number } | null = null;
    w.beforeMerge = async () => {
      const state = await st.getRecState(reco.id);
      seen = {
        baselineTitle: state?.baselineSnapshot?.pages.find((p) => p.url.endsWith("/page"))?.title,
        mergedBy: state?.mergedBy ?? null,
        commit: state?.mergeCommitSha ?? null,
        status: await statusOf(reco.id),
        hits,
      };
    };

    // Cycle 1 : fusion en trois temps.
    const c1 = await cycle(0);
    expect(stepOf(c1, "merge").processed).toBe(1);
    expect(w.mergeCalls).toEqual([{ number: 7, sha: w.pr(7).headSha }]);
    expect(seen).toMatchObject({ baselineTitle: "Page v1", mergedBy: "AUTOPILOT", commit: null, status: "READY_TO_MERGE" });
    expect((seen as unknown as { hits: number }).hits).toBeGreaterThan(0); // instantané pris AVANT l'appel de fusion
    let state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ mergedBy: "AUTOPILOT", mergedAt: at(0), mergeCommitSha: mergeShaOf(7), deployState: "WAITING", deployStartedAt: at(0), postDeployState: "PENDING", attentionReason: null });
    expect(state?.baselineSnapshot?.pages.find((p) => p.url.endsWith("/page"))?.title).toBe("Page v1");
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).prState).toBe("MERGED");
    expect(await events("MERGED")).toHaveLength(1);

    // La nouvelle version est en ligne.
    (web["/page"] as WebPage).title = "Page v2";

    // Cycles 2 et 3 : workflow en attente puis en cours, puis réussi.
    await cycle(1);
    setRuns(7, [queuedRun()]);
    await cycle(1.5);
    expect((await st.getRecState(reco.id))?.deployState).toBe("RUNNING"); // en file d'attente = déploiement en cours de suivi
    setRuns(7, [runningRun()]);
    await cycle(2);
    expect((await st.getRecState(reco.id))?.deployState).toBe("RUNNING");
    setRuns(7, [okRun()]);
    await cycle(3);
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ deployState: "SUCCEEDED", deployFinishedAt: at(3), postDeployState: "PENDING" });
    expect(await events("DEPLOY_OK")).toHaveLength(1);

    // Pause de stabilisation : aucune requête au site avant 60 s.
    const hitsBefore = hits;
    await cycle(3.5);
    expect(hits).toBe(hitsBefore);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // Contrôle en ligne réussi.
    await cycle(5);
    expect(await statusOf(reco.id)).toBe("DONE");
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PASSED", postDeployAt: at(5), attentionReason: null });
    expect(state?.postDeployResult?.ok).toBe(true);
    expect(await events("POSTCHECK_OK")).toHaveLength(1);

    // Idempotence : plus aucun changement, plus aucune requête.
    const before = await snapshot();
    const hitsAfter = hits;
    const callsAfter = w.workflowCalls.length;
    for (const minute of [10, 20, 40]) {
      const c = await cycle(minute);
      expect(c.steps.reduce((sum, s) => sum + s.processed, 0)).toBe(0);
    }
    expect(await snapshot()).toBe(before);
    expect(hits).toBe(hitsAfter);
    expect(w.workflowCalls.length).toBe(callsAfter);
    expect(w.mergeCalls).toHaveLength(1);
    expect(w.reverts).toHaveLength(0);
  });

  it("2. déploiement en échec : retour arrière complet, site suspendu, plus aucune fusion, jamais de seconde annulation", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7, { title: "Titre de la page d'accueil" });
    const original = w.pr(7);
    original.files = ["src/app/page.tsx", "src/content/accueil.md"];
    await cycle(0);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // Le workflow échoue : retour arrière lancé dans le même cycle.
    setRuns(7, [failedRun()]);
    await cycle(1);
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "FAILED", rollbackState: "PR_OPEN", rollbackPrNumber: 100, rollbackAt: at(1), attentionReason: "DEPLOY_FAILED" });
    expect(w.reverts).toHaveLength(1);
    expect(w.reverts[0]).toMatchObject({ original: 7, number: 100 });
    expect(w.reverts[0]?.title).toContain("Annulation automatique");
    expect(w.pr(100).files).toEqual(original.files); // mêmes fichiers que la PR d'origine
    expect(await pausedAt(site.id)).toEqual(at(1));
    expect(await events("DEPLOY_FAILED")).toHaveLength(1);
    expect(await events("ROLLBACK_STARTED")).toHaveLength(1);
    expect(await events("SITE_PAUSED")).toHaveLength(1);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    // CI de l'annulation en attente (PENDING) : on attend, rien ne se duplique.
    expect(w.pr(100).checks).toBe("PENDING");
    await cycle(2);
    await cycle(3);
    expect(mergedPrs()).toEqual([7]);
    expect(w.reverts).toHaveLength(1);

    // CI verte : fusion de l'annulation, seule, épinglée sur son commit de tête.
    w.pr(100).checks = "SUCCESS";
    await cycle(4);
    expect(w.mergeCalls).toEqual([
      { number: 7, sha: original.headSha },
      { number: 100, sha: w.pr(100).headSha },
    ]);
    expect((await st.getRecState(reco.id))?.rollbackState).toBe("MERGED");

    // Déploiement de l'annulation : en cours, puis réussi.
    w.runs.set(mergeShaOf(100), [runningRun(60)]);
    await cycle(6);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    w.runs.set(mergeShaOf(100), [okRun(61)]);
    await cycle(8);
    expect(await statusOf(reco.id)).toBe("ROLLED_BACK");
    expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "DONE", attentionReason: "ROLLED_BACK" });
    expect(await events("ROLLBACK_DONE")).toHaveLength(1);
    expect(await pausedAt(site.id)).toEqual(at(1)); // toujours suspendu, date d'origine conservée
    expect(await events("SITE_PAUSED")).toHaveLength(1);

    // Une nouvelle recommandation prête sur ce site n'est plus fusionnée.
    const next = await mkReco(site.id, 8);
    for (const minute of [10, 11, 30]) await cycle(minute);
    expect(mergedPrs()).toEqual([7, 100]);
    expect(await statusOf(next.id)).toBe("READY_TO_MERGE");
    const blocked = (await events("MERGE_BLOCKED", next.id)).filter((e) => e.rule === "SITE_PAUSED");
    expect(blocked).toHaveLength(1);

    // Relances de cycles : jamais de seconde PR de retour arrière, plus rien ne bouge.
    const before = await snapshot();
    for (const minute of [40, 60, 90]) await cycle(minute);
    expect(await snapshot()).toBe(before);
    expect(w.reverts).toHaveLength(1);
    expect(await events("ROLLBACK_STARTED")).toHaveLength(1);
  });

  describe("3. contrôle en ligne en échec", () => {
    const faults: [string, (page: WebPage) => void, string][] = [
      ["le site renvoie 500", (p) => (p.status = 500), "PAGE_5XX"],
      ["le titre disparaît", (p) => (p.title = null), "PAGE_TITLE"],
      ["noindex apparu", (p) => (p.noindex = true), "PAGE_NOINDEX"],
    ];
    it.each(faults)("%s après la fusion : trois contrôles espacés, échec confirmé, retour arrière", async (_label, fault, check) => {
      const site = await mkSite();
      const reco = await mkReco(site.id, 7);
      await cycle(0);
      fault(web["/page"] as WebPage);
      setRuns(7, [okRun()]);
      await cycle(1); // déploiement réussi
      expect((await st.getRecState(reco.id))?.deployState).toBe("SUCCEEDED");

      // Premier échec : pas final, ni journal, ni retour arrière.
      await cycle(3);
      let state = await st.getRecState(reco.id);
      expect(state).toMatchObject({ postDeployState: "PENDING", postDeployAt: at(3), attentionReason: null });
      expect(state?.postDeployResult?.ok).toBe(false);
      expect(await events("POSTCHECK_FAILED")).toHaveLength(0);
      expect(w.reverts).toHaveLength(0);
      expect(await statusOf(reco.id)).toBe("DEPLOYING");

      // Avant le deuxième contrôle (+2 min) : aucune nouvelle requête.
      const hitsBefore = hits;
      await cycle(3.5);
      expect(hits).toBe(hitsBefore);

      // Deuxième contrôle (+2 min) : toujours en échec, pas encore final.
      await cycle(5.2);
      state = await st.getRecState(reco.id);
      expect(state).toMatchObject({ postDeployState: "PENDING", postDeployAt: at(3), attentionReason: null });
      expect(w.reverts).toHaveLength(0);
      const hitsSecond = hits;
      await cycle(6); // moins de 60 s après : rien
      expect(hits).toBe(hitsSecond);

      // Troisième contrôle (+5 min) : échec confirmé, retour arrière lancé.
      await cycle(8.2);
      state = await st.getRecState(reco.id);
      expect(state).toMatchObject({ postDeployState: "FAILED", rollbackState: "PR_OPEN", rollbackPrNumber: 100, attentionReason: "POSTCHECK_FAILED" });
      expect(state?.postDeployResult?.findings.filter((f) => !f.ok).map((f) => f.check)).toContain(check);
      expect(await events("POSTCHECK_FAILED")).toHaveLength(1);
      expect(w.reverts).toHaveLength(1);
      expect(w.reverts[0]?.body).toContain("contrôle après mise en ligne a échoué");
      expect(await pausedAt(site.id)).not.toBeNull();

      // Le retour arrière va à son terme.
      await finishRollback(7, 9);
      expect(await statusOf(reco.id)).toBe("ROLLED_BACK");
      expect(await st.getRecState(reco.id)).toMatchObject({ rollbackState: "DONE", attentionReason: "ROLLED_BACK" });
      expect(w.reverts).toHaveLength(1);
    });

    it("un défaut déjà présent dans la référence n'est pas imputé : DONE, aucun retour arrière", async () => {
      const site = await mkSite();
      const reco = await mkReco(site.id, 7);
      (web["/"] as WebPage).title = null; // titre de l'accueil déjà absent AVANT la fusion, et toujours après
      await cycle(0);
      expect((await st.getRecState(reco.id))?.baselineSnapshot?.pages.find((p) => p.url.endsWith("/"))?.title).toBeNull();
      setRuns(7, [okRun()]);
      await cycle(1);
      await cycle(3);
      expect(await statusOf(reco.id)).toBe("DONE");
      const state = await st.getRecState(reco.id);
      expect(state).toMatchObject({ postDeployState: "PASSED", attentionReason: null });
      expect(state?.postDeployResult?.ok).toBe(true);
      expect(await events("POSTCHECK_FAILED")).toHaveLength(0);
      expect(w.reverts).toHaveLength(0);
      expect(await pausedAt(site.id)).toBeNull();
    });
  });

  it("4. déploiement trop long : attention sans retour arrière ni nouvelle fusion, puis workflow tardif réussi, DONE", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const other = await mkReco(site.id, 8);
    await cycle(0);
    expect(mergedPrs()).toEqual([7]);
    setRuns(7, [runningRun()]);
    await cycle(1);
    expect((await st.getRecState(reco.id))?.deployState).toBe("RUNNING");

    // Plus de 30 minutes : TIMEOUT.
    await cycle(31);
    for (const minute of [33, 40]) await cycle(minute);
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "TIMEOUT", attentionReason: "DEPLOY_TIMEOUT", rollbackState: null });
    expect(await events("DEPLOY_TIMEOUT")).toHaveLength(1);
    expect(await events("ATTENTION_RAISED", reco.id)).toHaveLength(1);
    expect(w.reverts).toHaveLength(0);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect(await pausedAt(site.id)).toBeNull();
    // Aucune nouvelle fusion sur le dépôt tant que ce déploiement n'est pas sain.
    expect(mergedPrs()).toEqual([7]);
    expect(await statusOf(other.id)).toBe("READY_TO_MERGE");
    const blocked = await events("MERGE_BLOCKED", other.id);
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.every((e) => e.rule === "MERGE_IN_FLIGHT" || e.rule === "DEPLOY_UNHEALTHY")).toBe(true);

    // Le workflow finit tard : succès, attention levée, contrôle en ligne, DONE.
    setRuns(7, [okRun()]);
    await cycle(41);
    expect(await st.getRecState(reco.id)).toMatchObject({ deployState: "SUCCEEDED", attentionReason: null });
    expect(await events("DEPLOY_OK")).toHaveLength(1);
    expect(w.reverts).toHaveLength(0);
    await cycle(43);
    expect(await statusOf(reco.id)).toBe("DONE");
    expect(w.reverts).toHaveLength(0);

    // Le dépôt est de nouveau libre : la recommandation suivante est fusionnée.
    await cycle(44);
    expect(mergedPrs()).toEqual([7, 8]);
  });

  it("5. PR fusionnée à la main : jamais surveillée ni annulée, même si GitHub renvoie des workflows en échec", async () => {
    const site = await mkSite();
    w.anyRuns = [failedRun()];
    const mkManual = async (extra: Record<string, unknown>, state: Record<string, unknown>, prNumber: number) => {
      n += 1;
      const reco = await db.prisma.seoRecommendation.create({
        data: { siteId: site.id, source: "AUDIT", fingerprint: `fp${n}`, title: `Manuelle ${n}`, kind: "CODE", prNumber, prUrl: `https://github.com/acme/exemple/pull/${prNumber}`, prState: "MERGED", ...extra },
      });
      w.addPr(prNumber).state = "MERGED";
      await st.patchRecState(reco.id, state);
      return reco;
    };
    const byUser = await mkManual({ status: "MERGED" }, { mergedBy: "USER", mergedAt: at(-60), mergeCommitSha: "usermerge" }, 11);
    const noOwner = await mkManual({ status: "MERGED" }, { verifyState: "DONE", verifyVerdict: "OK" }, 12);
    const deploying = await mkManual({ status: "DEPLOYING" }, { mergedBy: "USER", mergedAt: at(-60), mergeCommitSha: "usermerge2", deployState: "FAILED", postDeployState: "FAILED" }, 13);

    const before = await snapshot();
    const hitsBefore = hits;
    for (const minute of [0, 5, 30, 90]) {
      const c = await cycle(minute);
      expect(c.steps.reduce((sum, s) => sum + s.processed, 0)).toBe(0);
    }
    expect(w.workflowCalls).toEqual([]);
    expect(w.reverts).toHaveLength(0);
    expect(w.mergeCalls).toHaveLength(0);
    expect(hits).toBe(hitsBefore);
    expect(await snapshot()).toBe(before);
    expect(await statusOf(byUser.id)).toBe("MERGED");
    expect(await statusOf(noOwner.id)).toBe("MERGED");
    expect(await statusOf(deploying.id)).toBe("DEPLOYING");
    expect(await pausedAt(site.id)).toBeNull();
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });

  it("6. deux recommandations prêtes sur le même dépôt : une fusion par cycle, la suivante attend le DONE, plafond du jour respecté", async () => {
    const site = await mkSite();
    await pol.saveSiteOverride(site.id, { maxMergesPerDay: 2 }, "USER");
    const a = await mkReco(site.id, 7);
    const b = await mkReco(site.id, 8);
    const c = await mkReco(site.id, 9);
    const inFlight: Record<number, number> = {};
    w.beforeMerge = async (number) => {
      inFlight[number] = await db.prisma.seoRecommendation.count({ where: { siteId: site.id, status: { in: ["MERGED", "DEPLOYING"] } } });
    };

    // Cycle 1 : seule la plus ancienne est fusionnée.
    await cycle(0);
    expect(mergedPrs()).toEqual([7]);
    expect(await statusOf(a.id)).toBe("DEPLOYING");
    expect(await statusOf(b.id)).toBe("READY_TO_MERGE");

    // Tant que la première n'est pas DONE, la seconde attend.
    await cycle(1);
    setRuns(7, [okRun()]);
    await cycle(2);
    await cycle(2.5); // pause de stabilisation (60 s après le déploiement réussi)
    expect(mergedPrs()).toEqual([7]);
    expect(await statusOf(a.id)).toBe("DEPLOYING");
    expect((await events("MERGE_BLOCKED", b.id)).some((e) => e.rule === "MERGE_IN_FLIGHT")).toBe(true);

    // Première DONE (même cycle : la fusion passe avant le contrôle), puis la seconde au cycle suivant.
    await cycle(4);
    expect(await statusOf(a.id)).toBe("DONE");
    expect(mergedPrs()).toEqual([7]);
    await cycle(5);
    expect(mergedPrs()).toEqual([7, 8]);
    expect(await statusOf(b.id)).toBe("DEPLOYING");
    setRuns(8, [okRun(10)]);
    await cycle(6);
    await cycle(8);
    expect(await statusOf(b.id)).toBe("DONE");

    // Plafond de 2 fusions par jour atteint : la troisième n'est jamais fusionnée.
    for (const minute of [9, 10, 60, 300]) await cycle(minute);
    expect(mergedPrs()).toEqual([7, 8]);
    expect(await statusOf(c.id)).toBe("READY_TO_MERGE");
    expect((await events("MERGE_BLOCKED", c.id)).some((e) => e.rule === "CAP_MERGES_PER_DAY")).toBe(true);
    // Jamais deux fusions simultanées.
    expect(inFlight).toEqual({ 7: 0, 8: 0 });
    // Le lendemain, le plafond repart de zéro.
    await cycle(24 * 60 + 10);
    expect(mergedPrs()).toEqual([7, 8, 9]);
  });

  describe("7. redémarrage entre l'intention et la confirmation", () => {
    it("PR en réalité fusionnée : le cycle suivant confirme et poursuit, une seule fusion", async () => {
      const site = await mkSite();
      const reco = await mkReco(site.id, 7);
      w.nextMerge = "merge-then-throw";

      const c1 = await cycle(0, { expectErrors: true });
      expect(stepOf(c1, "merge").errors.join(" ")).toMatch(/incertain/);
      expect(await st.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergedAt: at(0), mergeCommitSha: null });
      expect(await statusOf(reco.id)).toBe("READY_TO_MERGE");
      expect(w.pr(7).state).toBe("MERGED");

      const c2 = await cycle(1);
      expect(stepOf(c2, "merge").notes.join(" ")).toContain("Fusion reprise");
      expect(await st.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: mergeShaOf(7), deployState: "WAITING", postDeployState: "PENDING" });
      expect(await statusOf(reco.id)).toBe("DEPLOYING");
      expect(await events("MERGED")).toHaveLength(1);
      expect(mergedPrs()).toEqual([7]);

      // Le parcours se poursuit jusqu'au DONE.
      setRuns(7, [okRun()]);
      await cycle(2);
      await cycle(4);
      expect(await statusOf(reco.id)).toBe("DONE");
      expect(mergedPrs()).toEqual([7]);
      expect(await events("MERGED")).toHaveLength(1);
    });

    it("PR encore ouverte : l'intention est annulée puis la fusion refaite normalement", async () => {
      const site = await mkSite();
      const reco = await mkReco(site.id, 7);
      w.nextMerge = "throw";

      await cycle(0, { expectErrors: true });
      expect(await st.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergeCommitSha: null });
      expect(w.pr(7).state).toBe("OPEN");

      const c2 = await cycle(1);
      expect(stepOf(c2, "merge").notes.join(" ")).toContain("Intention de fusion annulée");
      expect(mergedPrs()).toEqual([7, 7]); // une tentative perdue, puis la fusion refaite
      expect(w.pr(7).state).toBe("MERGED");
      expect(await st.getRecState(reco.id)).toMatchObject({ mergedBy: "AUTOPILOT", mergedAt: at(1), mergeCommitSha: mergeShaOf(7) });
      expect(await statusOf(reco.id)).toBe("DEPLOYING");
      expect(await events("MERGED")).toHaveLength(1);

      // Plus de troisième tentative.
      await cycle(2);
      await cycle(3);
      expect(mergedPrs()).toEqual([7, 7]);
    });
  });

  it("8. commit reçu entre le verdict et la fusion (STALE_SHA) : intention annulée, pas de fusion, pas d'attention", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, 7);
    const verifiedHead = w.pr(7).headSha;
    w.beforeMerge = () => {
      w.pr(7).headSha = newSha(); // un commit arrive pendant l'appel
    };

    const c1 = await cycle(0);
    expect(stepOf(c1, "merge").processed).toBe(0);
    expect(w.mergeCalls).toEqual([{ number: 7, sha: verifiedHead }]);
    expect(w.pr(7).state).toBe("OPEN");
    expect(await st.getRecState(reco.id)).toMatchObject({ mergedBy: null, mergedAt: null, mergeCommitSha: null, attentionReason: null });
    expect(await statusOf(reco.id)).toBe("READY_TO_MERGE");
    const blocked = await events("MERGE_BLOCKED", reco.id);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.message).toMatch(/a changé depuis la vérification/);
    expect(await events("ATTENTION_RAISED")).toHaveLength(0);
    expect(await events("MERGED")).toHaveLength(0);

    // Les cycles suivants attendent une nouvelle vérification, sans nouvel appel de fusion ni attention.
    await cycle(1);
    await cycle(2);
    expect(w.mergeCalls).toHaveLength(1);
    expect((await st.getRecState(reco.id))?.attentionReason).toBeNull();
    expect(await events("ATTENTION_RAISED")).toHaveLength(0);
    expect(w.reverts).toHaveLength(0);
  });

  describe("9. variables d'environnement", () => {
    it("fusions désactivées (variable absente ou fausse) : aucune fusion, mais le suivi d'une fusion déjà faite continue", async () => {
      const site = await mkSite();
      const first = await mkReco(site.id, 7);
      const second = await mkReco(site.id, 8);

      for (const [minute, env] of [[0, ENV_MERGE_ABSENT], [1, ENV_MERGE_FALSE]] as const) {
        const c = await cycle(minute, { env });
        expect(stepOf(c, "merge")).toMatchObject({ processed: 0, skipped: "MERGE_DISABLED" });
      }
      expect(w.mergeCalls).toHaveLength(0);
      expect(await statusOf(first.id)).toBe("READY_TO_MERGE");

      // Activées : la première est fusionnée.
      await cycle(2);
      expect(mergedPrs()).toEqual([7]);

      // Désactivées de nouveau : le déploiement et le contrôle de la fusion faite continuent, aucune autre fusion.
      setRuns(7, [okRun()]);
      await cycle(3, { env: ENV_MERGE_FALSE });
      expect((await st.getRecState(first.id))?.deployState).toBe("SUCCEEDED");
      await cycle(5, { env: ENV_MERGE_ABSENT });
      expect(await statusOf(first.id)).toBe("DONE");
      await cycle(6, { env: ENV_MERGE_FALSE });
      expect(mergedPrs()).toEqual([7]);
      expect(await statusOf(second.id)).toBe("READY_TO_MERGE");
    });

    it("jeton absent : MERGE_TOKEN_MISSING et attention une seule fois ; le jeton revenu lève l'attention et la fusion a lieu", async () => {
      const site = await mkSite();
      const reco = await mkReco(site.id, 7);

      const c1 = await cycle(0, { env: ENV_NO_TOKEN });
      expect(stepOf(c1, "merge").skipped).toBe("MERGE_TOKEN_MISSING");
      expect(w.mergeCalls).toHaveLength(0);
      expect(await st.getRecState(reco.id)).toMatchObject({ attentionReason: "MERGE_TOKEN_MISSING", mergedBy: null });
      expect((await events("MERGE_BLOCKED", reco.id)).filter((e) => e.rule === "MERGE_TOKEN_MISSING")).toHaveLength(1);
      expect(await events("ATTENTION_RAISED", reco.id)).toHaveLength(1);
      expect(await statusOf(reco.id)).toBe("READY_TO_MERGE");

      await cycle(1, { env: ENV_NO_TOKEN });
      await cycle(2, { env: ENV_NO_TOKEN });
      expect(w.mergeCalls).toHaveLength(0);
      expect(await events("ATTENTION_RAISED", reco.id)).toHaveLength(1);

      await cycle(3);
      expect(mergedPrs()).toEqual([7]);
      expect(await st.getRecState(reco.id)).toMatchObject({ attentionReason: null, mergedBy: "AUTOPILOT", mergeCommitSha: mergeShaOf(7) });
      expect(await statusOf(reco.id)).toBe("DEPLOYING");
    });
  });
});
