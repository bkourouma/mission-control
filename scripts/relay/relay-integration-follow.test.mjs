import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main, parseArgs, runIntegrate, stopPreview } from "./integration-follow.mjs";
import { tryAcquire } from "./locks.mjs";
import { listFixRequests, loadIntegration, loadPr, saveIntegration, savePr } from "./state.mjs";

const AGENT = "agent-secret-token-xyz";
const INGEST = "ingest-secret-token-abc";
const GHTOK = `ghp_${"Z".repeat(36)}`;

let root;
let sd;
let workRoot;
let prsByRepo;
let baseShaByRepo;
let calls;
let runs;
let stops;
let runImpl;

const green = [{ __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];
const rawPr = (n, over = {}) => ({
  number: n,
  url: `https://github.com/o/r/pull/${n}`,
  title: `PR ${n}`,
  headRefName: `claude/issue-${n}`,
  baseRefName: "main",
  headRefOid: `sha${n}`,
  state: "OPEN",
  isDraft: false,
  mergedAt: null,
  closedAt: null,
  createdAt: "2026-10-26T10:00:00Z",
  updatedAt: "2026-10-27T10:00:00Z",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "",
  reviews: [],
  comments: [],
  statusCheckRollup: green,
  isCrossRepository: false,
  author: { login: "claude" },
  ...over,
});

/** Faux exec : gh pr list lit prsByRepo, gh api …/branches/<base> lit baseShaByRepo ; tout le reste réussit. Toutes les commandes sont notées. */
const fakeExec = async (parts, args) => {
  calls.push([...parts, ...args]);
  if (parts[0] === "gh" && args[0] === "pr" && args[1] === "list") {
    const repo = args[args.indexOf("--repo") + 1];
    if (!prsByRepo[repo]) return { code: 1, stdout: "", stderr: "HTTP 404" };
    // Comme gh : filtre --state, plus récentes d'abord (updatedAt), puis coupe à --limit.
    const state = arg(args, "--state");
    const limit = Number(arg(args, "--limit"));
    let list = prsByRepo[repo];
    if (state === "open") list = list.filter((p) => String(p.state).toUpperCase() === "OPEN");
    list = [...list].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, limit);
    return { code: 0, stdout: JSON.stringify(list), stderr: "" };
  }
  const branch = parts[0] === "gh" && args[0] === "api" ? /^repos\/([^/]+\/[^/]+)\/branches\//.exec(args[1] ?? "") : null;
  if (branch) {
    const sha = baseShaByRepo[branch[1]] ?? "b".repeat(40);
    return sha ? { code: 0, stdout: `${sha}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "HTTP 502: Bad Gateway" };
  }
  return { code: 0, stdout: "", stderr: "" };
};

const arg = (args, name) => args[args.indexOf(name) + 1];
const readyResult = (over = {}) => ({
  verdict: "READY_TO_MERGE",
  integrationBranch: "claude/integration",
  branches: [],
  conflicts: [],
  reasons: ["Toutes les branches sont intégrées"],
  notes: [],
  preview: null,
  ...over,
});
/** Faux integrate : écrit le JSON demandé par --out. */
const writeResult = (args, result) => {
  const f = arg(args, "--out");
  mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(f, JSON.stringify(result));
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "relay-intfollow-"));
  sd = join(root, "state");
  workRoot = join(root, "work");
  prsByRepo = { "o/r": [rawPr(7), rawPr(9)] };
  baseShaByRepo = {};
  calls = [];
  runs = [];
  stops = [];
  runImpl = async ({ args }) => {
    const branches = arg(args, "--branches").split(",");
    writeResult(args, readyResult({ branches: branches.map((name) => ({ name, status: "integree" })) }));
    return { code: 0, resultFile: arg(args, "--out") };
  };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const envFor = (over = {}) => ({ WORK_ROOT: workRoot, MC_STATE_DIR: sd, MC_PR_FOLLOW_REPOS: "o/r", AGENT_TOKEN: AGENT, INGEST_TOKEN: INGEST, GH_TOKEN: GHTOK, CLAUDE_CODE_OAUTH_TOKEN: "oauth-xyz", ANTHROPIC_API_KEY: "sk-ant-abcdefghijk", ANTHROPIC_BASE_URL: "http://proxy", PATH: process.env.PATH, ...over });
async function cycle(over = {}, argv = [], extra = {}) {
  const lines = [];
  const errors = [];
  const code = await main({
    argv,
    env: envFor(over),
    log: (m) => lines.push(String(m)),
    logError: (m) => errors.push(String(m)),
    fetchImpl: undefined,
    exec: fakeExec,
    now: () => Date.parse("2026-10-27T12:00:00Z"),
    runIntegrate: async (a) => {
      runs.push(a);
      return runImpl(a);
    },
    stopPreview: async (a) => {
      stops.push(a);
      return { notes: [] };
    },
    ...extra,
  });
  return { code, out: lines.join("\n"), err: errors.join("\n"), all: `${lines.join("\n")}\n${errors.join("\n")}` };
}

describe("parseArgs", () => {
  it("options valides et mauvais usage", () => {
    expect(parseArgs(["--dry-run", "--repo", "o/r"])).toEqual({ dryRun: true, repo: "o/r" });
    expect(parseArgs(["--repo=o/r"]).repo).toBe("o/r");
    expect(parseArgs(["--repo", "mauvais"]).error).toBeTruthy();
    expect(parseArgs(["--x"]).error).toBeTruthy();
  });
});

describe("cycle complet", () => {
  it("READY_TO_MERGE : lance integrate sur les branches du lot, écrit la fiche, aucune commande d'écriture", async () => {
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(runs).toHaveLength(1);
    const args = runs[0].args;
    expect(arg(args, "--branches")).toBe("claude/issue-7,claude/issue-9");
    expect(arg(args, "--default-branch")).toBe("main");
    expect(arg(args, "--integration-branch")).toBe("claude/integration");
    expect(arg(args, "--repo-dir")).toMatch(/o__r\.git$/);
    expect(args).not.toContain("--keep-running");
    expect(runs[0].timeoutMs).toBe(35 * 60_000);

    const entry = loadIntegration(sd, "o/r");
    expect(entry).toMatchObject({ repo: "o/r", verdict: "READY_TO_MERGE", defaultBranch: "main", integrationBranch: "claude/integration", pullRequests: [7, 9], heads: { 7: "sha7", 9: "sha9" }, previewUrl: null, preview: null, failedRetries: 0 });
    expect(entry.signature).toMatch(/^[0-9a-f]{40}$/);
    expect(entry.resultFile).toBe(arg(args, "--out"));
    expect(r.out).toMatch(/o\/r : intégration lancée \(PR #7, #9\)/);
    expect(r.out).toMatch(/o\/r : verdict READY_TO_MERGE/);

    // jamais de fusion ni de poussée par ce script
    const flat = calls.map((c) => c.join(" "));
    expect(flat.some((c) => /\bpush\b|\bmerge\b|pr (merge|create|edit|comment)/.test(c))).toBe(false);
    expect(flat.filter((c) => c.startsWith("gh")).every((c) => /^gh (pr list|repo clone|api repos\/o\/r\/branches\/main --jq \.commit\.sha$)/.test(c))).toBe(true);
    // verrou libéré
    expect(existsSync(join(sd, "locks", "integration-follow.lock"))).toBe(false);
    expect(existsSync(join(sd, "locks", "repo-o__r.lock"))).toBe(false);
  });

  it("2e cycle avec le même lot : rien n'est relancé ; un nouveau sha relance", async () => {
    await cycle();
    const again = await cycle();
    expect(runs).toHaveLength(1);
    expect(again.out).toMatch(/rien à faire \(lot inchangé \(verdict READY_TO_MERGE\)\)/);
    prsByRepo["o/r"] = [rawPr(7), rawPr(9, { headRefOid: "nouveau" })];
    await cycle();
    expect(runs).toHaveLength(2);
    expect(loadIntegration(sd, "o/r").heads[9]).toBe("nouveau");
  });

  it("MC_INTEGRATION_KEEP_RUNNING=1 : --keep-running, site noté dans la fiche", async () => {
    runImpl = async ({ args }) => {
      writeResult(args, readyResult({ branches: [{ name: "claude/issue-7", status: "integree" }], preview: { keptRunning: true, pid: 4242, port: 4100, url: "http://127.0.0.1:4100", worktree: join(workRoot, "integration", "x", "integration") } }));
      return { code: 0, resultFile: arg(args, "--out") };
    };
    await cycle({ MC_INTEGRATION_KEEP_RUNNING: "1" });
    expect(runs[0].args).toContain("--keep-running");
    const e = loadIntegration(sd, "o/r");
    expect(e.previewUrl).toBe("http://127.0.0.1:4100");
    expect(e.preview).toMatchObject({ pid: 4242, port: 4100, workDir: join(workRoot, "integration", "x") });
  });

  it("un site resté en marche est arrêté avant le nouveau passage", async () => {
    saveIntegration(sd, { repo: "o/r", signature: "ancienne", verdict: "READY_TO_MERGE", updatedAt: "2026-10-27T10:00:00Z", failedRetries: 0, preview: { pid: 4242, port: 4100, worktree: "/w/wt", workDir: "/w" } });
    await cycle();
    expect(stops).toHaveLength(1);
    expect(stops[0].preview.pid).toBe(4242);
    expect(runs).toHaveLength(1);
    expect(loadIntegration(sd, "o/r").preview).toBeNull();
  });

  it("l'environnement du processus fils n'a aucun des jetons ; les journaux non plus", async () => {
    const r = await cycle();
    const env = runs[0].env;
    for (const k of ["INGEST_TOKEN", "AGENT_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]) expect(env).not.toHaveProperty(k);
    expect(env.GH_TOKEN).toBe(GHTOK);
    expect(env.MC_INTEGRATION_WORK_ROOT).toBe(join(workRoot, "integration"));
    for (const s of [AGENT, INGEST, GHTOK, "oauth-xyz"]) expect(r.all).not.toContain(s);
    expect(JSON.stringify(loadIntegration(sd, "o/r"))).not.toContain(GHTOK);
  });
});

describe("NEEDS_FIX", () => {
  it("conflit : demande de correction (contexte integration) et fiche de PR", async () => {
    prsByRepo["o/r"] = [rawPr(7), rawPr(9)];
    runImpl = async ({ args }) => {
      writeResult(args, readyResult({ verdict: "NEEDS_FIX", branches: [{ name: "claude/issue-7", status: "integree" }, { name: "claude/issue-9", status: "conflit" }], conflicts: [{ branch: "claude/issue-9", files: ["a.html", "b.html"] }], reasons: ["1 conflit"] }));
      return { code: 0, resultFile: arg(args, "--out") };
    };
    const r = await cycle();
    expect(loadIntegration(sd, "o/r")).toMatchObject({ verdict: "NEEDS_FIX", pullRequests: [7] });
    const reqs = listFixRequests(sd);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ id: "o__r-9-1", repo: "o/r", number: 9, branch: "claude/issue-9", baseBranch: "main", headSha: "sha9", attempt: 1, maxAttempts: 2, context: "integration" });
    expect(reqs[0].failures).toEqual([{ name: "Conflit d'intégration avec main", url: null, logTail: "Fichiers en conflit : a.html, b.html" }]);
    expect(loadPr(sd, "o/r", 9).fix).toMatchObject({ attempts: 1, state: "QUEUED", forSha: "sha9", lastError: null });
    expect(r.out).toMatch(/o\/r#9 : demande de correction déposée/);
  });

  it("tentatives épuisées : pas de demande, fix.state = EXHAUSTED", async () => {
    savePr(sd, { repo: "o/r", number: 9, url: "u", branch: "claude/issue-9", fix: { attempts: 2, state: "FAILED", lastAttemptAt: null, lastError: null, forSha: "x" } });
    runImpl = async ({ args }) => {
      writeResult(args, readyResult({ verdict: "NEEDS_FIX", branches: [{ name: "claude/issue-7", status: "integree" }], conflicts: [{ branch: "claude/issue-9", files: ["a"] }] }));
      return { code: 0, resultFile: arg(args, "--out") };
    };
    await cycle();
    expect(listFixRequests(sd)).toEqual([]);
    expect(loadPr(sd, "o/r", 9).fix.state).toBe("EXHAUSTED");
  });

  it("erreur SEO avec deux PR intégrées : aucune demande, note dans la fiche", async () => {
    runImpl = async ({ args }) => {
      writeResult(args, readyResult({ verdict: "NEEDS_FIX", branches: [{ name: "claude/issue-7", status: "integree" }, { name: "claude/issue-9", status: "integree" }], comparison: { hasBaseline: true, newIssues: [{ path: "/", code: "h1_missing", level: "error", message: "Aucun H1" }] } }));
      return { code: 0, resultFile: arg(args, "--out") };
    };
    await cycle();
    expect(listFixRequests(sd)).toEqual([]);
    expect(loadIntegration(sd, "o/r").notes).toContain("attribution impossible : plusieurs PR intégrées");
  });

  it("erreur SEO avec une seule PR intégrée : demande sur cette PR", async () => {
    prsByRepo["o/r"] = [rawPr(7)];
    runImpl = async ({ args }) => {
      writeResult(args, readyResult({ verdict: "NEEDS_FIX", branches: [{ name: "claude/issue-7", status: "integree" }], comparison: { hasBaseline: true, newIssues: [{ path: "/", code: "h1_missing", level: "error", message: "Aucun H1" }] } }));
      return { code: 0, resultFile: arg(args, "--out") };
    };
    await cycle();
    const reqs = listFixRequests(sd);
    expect(reqs.map((q) => q.number)).toEqual([7]);
    expect(reqs[0].failures[0].logTail).toMatch(/h1_missing/);
  });

  it("FAILED et READY_TO_MERGE : aucune demande", async () => {
    runImpl = async ({ args }) => {
      writeResult(args, readyResult({ verdict: "FAILED", conflicts: [{ branch: "claude/issue-9", files: ["a"] }] }));
      return { code: 0, resultFile: arg(args, "--out") };
    };
    await cycle();
    expect(listFixRequests(sd)).toEqual([]);
  });
});

describe("cas où rien n'est lancé", () => {
  it("lot non prêt : rien lancé, raison journalisée", async () => {
    prsByRepo["o/r"] = [rawPr(8, { statusCheckRollup: [{ __typename: "CheckRun", name: "ci", status: "IN_PROGRESS", conclusion: null }] }), rawPr(9)];
    const r = await cycle();
    expect(runs).toHaveLength(0);
    expect(r.out).toMatch(/lot non prêt \(PR #8 : CI en cours\)/);
    expect(loadIntegration(sd, "o/r")).toBeNull();
    expect(calls.some((c) => c.includes("clone") || c.includes("fetch"))).toBe(false);
  });

  it("dépôt occupé par un autre processus vivant : rien lancé, pas d'erreur", async () => {
    const held = tryAcquire(join(sd, "locks"), "repo-o__r", { info: { kind: "RUN" } });
    expect(held.acquired).toBe(true);
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(runs).toHaveLength(0);
    expect(r.out).toMatch(/dépôt occupé, repris au prochain cycle/);
    expect(r.err).toBe("");
    expect(existsSync(join(sd, "locks", "repo-o__r.lock"))).toBe(true); // pas libéré par nous
    held.release();
  });

  it("cycle déjà en cours : on saute", async () => {
    const held = tryAcquire(join(sd, "locks"), "integration-follow");
    const r = await cycle();
    expect(r.out).toMatch(/déjà en cours, on saute/);
    expect(runs).toHaveLength(0);
    expect(calls).toHaveLength(0);
    held.release();
  });

  it("--dry-run : rien écrit, rien exécuté", async () => {
    saveIntegration(sd, { repo: "o/zz", signature: "s", verdict: "READY_TO_MERGE", updatedAt: "2026-10-27T10:00:00Z", failedRetries: 0, preview: { pid: 5 } });
    const r = await cycle({}, ["--dry-run", "--repo", "o/r"]);
    expect(r.out).toMatch(/intégration serait lancée \(PR #7, #9/);
    expect(runs).toHaveLength(0);
    expect(stops).toHaveLength(0);
    expect(loadIntegration(sd, "o/r")).toBeNull();
    expect(existsSync(join(sd, "locks"))).toBe(false);
    expect(existsSync(join(workRoot))).toBe(false);
    // lectures seules : relevé des PR et commit de la base
    expect(calls.every((c) => c[0] === "gh" && ((c[1] === "pr" && c[2] === "list") || (c[1] === "api" && /\/branches\//.test(c[2]))))).toBe(true);
  });

  it("--dry-run avec un lot disparu : la fiche reste", async () => {
    saveIntegration(sd, { repo: "o/r", signature: "s", verdict: "READY_TO_MERGE", updatedAt: "2026-10-27T10:00:00Z", failedRetries: 0, preview: { pid: 5 } });
    prsByRepo["o/r"] = [];
    const r = await cycle({}, ["--dry-run"]);
    expect(r.out).toMatch(/serait supprimée/);
    expect(loadIntegration(sd, "o/r")).not.toBeNull();
    expect(stops).toHaveLength(0);
  });

  it("MC_INTEGRATION_ENABLED=0 : ne fait rien", async () => {
    const r = await cycle({ MC_INTEGRATION_ENABLED: "0" });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/désactivée/);
    expect(calls).toHaveLength(0);
    expect(runs).toHaveLength(0);
    expect(existsSync(join(sd, "locks"))).toBe(false);
  });

  it("branche d'intégration hors claude/ : refusée (code 2)", async () => {
    const r = await cycle({ MC_INTEGRATION_BRANCH: "main" });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/MC_INTEGRATION_BRANCH/);
    expect(runs).toHaveLength(0);
  });

  it("mauvais usage : code 2", async () => {
    expect((await cycle({}, ["--nimporte"])).code).toBe(2);
  });

  it("gh en erreur pour un dépôt : ignoré, la fiche n'est pas touchée", async () => {
    saveIntegration(sd, { repo: "o/r", signature: "s", verdict: "READY_TO_MERGE", updatedAt: "2026-10-27T10:00:00Z", failedRetries: 0 });
    prsByRepo = {};
    const r = await cycle();
    expect(r.out).toMatch(/o\/r : ignoré/);
    expect(loadIntegration(sd, "o/r")).not.toBeNull();
  });

  it("au plus MAX_PER_CYCLE dépôts par cycle", async () => {
    prsByRepo = { "o/a": [rawPr(1)], "o/b": [rawPr(2)], "o/c": [rawPr(3)] };
    const r = await cycle({ MC_PR_FOLLOW_REPOS: "o/a,o/b,o/c", MC_INTEGRATION_MAX_PER_CYCLE: "2" });
    expect(runs).toHaveLength(2);
    expect(r.out).toMatch(/o\/c : reporté au prochain cycle/);
    await cycle({ MC_PR_FOLLOW_REPOS: "o/a,o/b,o/c", MC_INTEGRATION_MAX_PER_CYCLE: "2" });
    expect(runs).toHaveLength(3);
  });
});

describe("relevé des PR ouvertes", () => {
  it("interroge --state open (limite 200) : une vieille PR ouverte et rouge parmi > 100 PR bloque le lot", async () => {
    const red = [{ __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "FAILURE" }];
    const merged = Array.from({ length: 150 }, (_, i) => rawPr(1000 + i, { state: "MERGED", mergedAt: "2026-10-27T11:00:00Z", updatedAt: "2026-10-27T11:30:00Z" }));
    prsByRepo["o/r"] = [rawPr(7), rawPr(9, { statusCheckRollup: red, updatedAt: "2026-01-01T10:00:00Z", createdAt: "2026-01-01T10:00:00Z" }), ...merged];
    const r = await cycle();
    const list = calls.find((c) => c[0] === "gh" && c[1] === "pr" && c[2] === "list");
    expect(arg(list, "--state")).toBe("open");
    expect(Number(arg(list, "--limit"))).toBeGreaterThanOrEqual(200);
    expect(runs).toHaveLength(0);
    expect(r.out).toMatch(/lot non prêt|PR #9/);
  });
});

describe("commit de la branche de base", () => {
  it("nouveau commit sur la base : un lot en échec est relancé, essais remis à zéro", async () => {
    runImpl = async ({ args }) => ({ code: -1, resultFile: arg(args, "--out"), timedOut: true, stderrTail: "" });
    await cycle();
    saveIntegration(sd, { ...loadIntegration(sd, "o/r"), failedRetries: 3 });
    const r1 = await cycle({}, [], { now: () => Date.parse("2026-10-27T15:00:00Z") });
    expect(runs).toHaveLength(1);
    expect(r1.out).toMatch(/échec inchangé/);

    baseShaByRepo["o/r"] = "c".repeat(40); // correction fusionnée sur main
    const r2 = await cycle();
    expect(runs).toHaveLength(2);
    expect(r2.out).toMatch(/intégration lancée \(PR #7, #9\) - lot modifié/);
    expect(loadIntegration(sd, "o/r").failedRetries).toBe(0);
  });

  it("même commit : un lot prêt n'est pas relancé", async () => {
    await cycle();
    const r = await cycle();
    expect(runs).toHaveLength(1);
    expect(r.out).toMatch(/lot inchangé \(verdict READY_TO_MERGE\)/);
  });

  it("commit illisible : dépôt sauté pour ce cycle, la fiche n'est pas touchée", async () => {
    await cycle();
    const before = loadIntegration(sd, "o/r");
    baseShaByRepo["o/r"] = "";
    const r = await cycle();
    expect(r.out).toMatch(/o\/r : ignoré \(commit de la branche main illisible\)/);
    expect(runs).toHaveLength(1);
    expect(loadIntegration(sd, "o/r")).toEqual(before);
  });
});

describe("lot disparu", () => {
  it("arrête le site, supprime la fiche", async () => {
    saveIntegration(sd, { repo: "o/r", signature: "s", verdict: "READY_TO_MERGE", updatedAt: "2026-10-27T10:00:00Z", failedRetries: 0, preview: { pid: 4242, port: 4100, worktree: "/w/wt", workDir: "/w" } });
    prsByRepo["o/r"] = [rawPr(7, { state: "MERGED", mergedAt: "2026-10-27T11:00:00Z" })];
    const r = await cycle();
    expect(stops).toHaveLength(1);
    expect(stops[0].preview.pid).toBe(4242);
    expect(loadIntegration(sd, "o/r")).toBeNull();
    expect(runs).toHaveLength(0);
    expect(r.out).toMatch(/lot disparu/);
  });
});

describe("échecs de l'outil", () => {
  it("délai dépassé : FAILED, puis nouvel essai seulement après le délai", async () => {
    runImpl = async ({ args }) => ({ code: -1, resultFile: arg(args, "--out"), timedOut: true, stderrTail: "" });
    await cycle();
    const e = loadIntegration(sd, "o/r");
    expect(e.verdict).toBe("FAILED");
    expect(e.notes.join()).toMatch(/délai dépassé/);
    await cycle();
    expect(runs).toHaveLength(1);
    // une heure plus tard : nouvel essai
    const later = () => Date.parse("2026-10-27T13:30:00Z");
    await cycle({}, [], { now: later });
    expect(runs).toHaveLength(2);
    expect(loadIntegration(sd, "o/r").failedRetries).toBe(1);
  });

  it("JSON illisible : FAILED avec une note, aucune exception", async () => {
    runImpl = async ({ args }) => {
      writeFileSync(arg(args, "--out"), "{pas du json");
      return { code: 0, resultFile: arg(args, "--out") };
    };
    const r = await cycle();
    expect(r.code).toBe(0);
    const e = loadIntegration(sd, "o/r");
    expect(e.verdict).toBe("FAILED");
    expect(e.notes.join()).toMatch(/illisible/);
  });

  it("fichier absent et code non nul : FAILED, message d'erreur masqué", async () => {
    runImpl = async ({ args }) => ({ code: 1, resultFile: arg(args, "--out"), stderrTail: `fatal: ${GHTOK}` });
    const r = await cycle();
    const e = loadIntegration(sd, "o/r");
    expect(e.verdict).toBe("FAILED");
    expect(e.notes.join()).toMatch(/code 1/);
    expect(JSON.stringify(e)).not.toContain(GHTOK);
    expect(r.all).not.toContain(GHTOK);
  });

  it("un runIntegrate qui lève ne casse pas le cycle ; le verrou de dépôt est libéré", async () => {
    runImpl = async () => {
      throw new Error("boum");
    };
    const r = await cycle();
    expect(r.code).toBe(0);
    expect(r.err).toMatch(/erreur inattendue \(boum\)/);
    expect(existsSync(join(sd, "locks", "repo-o__r.lock"))).toBe(false);
    expect(existsSync(join(sd, "locks", "integration-follow.lock"))).toBe(false);
  });
});

describe("runIntegrate réel (faux script)", () => {
  const script = (body) => {
    const p = join(root, "faux-integrate.mjs");
    writeFileSync(p, body);
    return p;
  };

  it("transmet les arguments sans shell et l'environnement reçu", async () => {
    const dump = join(root, "dump.json");
    const p = script(`import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(dump)}, JSON.stringify({ argv: process.argv.slice(2), env: process.env })); const i = process.argv.indexOf("--out"); writeFileSync(process.argv[i+1], "{}");`);
    const out = join(root, "res.json");
    const res = await runIntegrate({ script: p, args: ["--branches", "a;b $(x)", "--out", out], env: { PATH: process.env.PATH, FOO: "bar" }, timeoutMs: 20_000 });
    expect(res).toMatchObject({ code: 0, resultFile: out, timedOut: false });
    const d = JSON.parse(readFileSync(dump, "utf8"));
    expect(d.argv[1]).toBe("a;b $(x)");
    expect(d.env.FOO).toBe("bar");
    expect(d.env).not.toHaveProperty("AGENT_TOKEN");
  });

  it("délai dépassé : processus tué, timedOut", async () => {
    const p = script(`setInterval(() => {}, 1000);`);
    const t0 = Date.now();
    const res = await runIntegrate({ script: p, args: ["--out", join(root, "x.json")], env: { PATH: process.env.PATH }, timeoutMs: 300, killGraceMs: 300 });
    expect(res.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(15_000);
  });

  it("code de sortie non nul et stderr conservé", async () => {
    const p = script(`console.error("zut"); process.exit(3);`);
    const res = await runIntegrate({ script: p, args: ["--out", join(root, "x.json")], env: { PATH: process.env.PATH }, timeoutMs: 20_000 });
    expect(res.code).toBe(3);
    expect(res.stderrTail).toMatch(/zut/);
  });
});

describe("stopPreview", () => {
  const mk = () => {
    const allowed = join(root, "wr");
    const workDir = join(allowed, "o__r", "wt-1");
    const worktree = join(workDir, "integration");
    mkdirSync(worktree, { recursive: true });
    return { allowed, workDir, worktree };
  };
  const base = (over = {}) => {
    const kills = [];
    const gitCalls = [];
    let alive = true;
    return {
      kills,
      gitCalls,
      args: {
        exec: async (p, a) => {
          gitCalls.push([...p, ...a]);
          return { code: 0, stdout: "", stderr: "" };
        },
        git: ["git"],
        cacheDir: "/cache/o__r.git",
        platform: "linux",
        alive: () => alive,
        kill: (pid, sig) => {
          kills.push([pid, sig]);
          alive = false;
        },
        sleep: async () => {},
        ...over,
      },
    };
  };

  it("cwd dans le worktree : tue le groupe, retire le worktree et le dossier", async () => {
    const { allowed, workDir, worktree } = mk();
    const b = base({ readCwd: () => join(worktree, "sous-dossier") });
    const r = await stopPreview({ ...b.args, allowedRoot: allowed, preview: { pid: 4242, worktree, workDir } });
    expect(b.kills).toEqual([[-4242, "SIGTERM"]]);
    expect(r.notes).toEqual([]);
    expect(b.gitCalls.some((c) => c.join(" ").includes("worktree remove --force"))).toBe(true);
    expect(existsSync(workDir)).toBe(false);
  });

  it("cwd ailleurs : rien n'est tué, note « arrêt non vérifiable »", async () => {
    const { allowed, workDir, worktree } = mk();
    const b = base({ readCwd: () => "/autre/projet" });
    const r = await stopPreview({ ...b.args, allowedRoot: allowed, preview: { pid: 4242, worktree, workDir } });
    expect(b.kills).toEqual([]);
    expect(r.notes.join()).toMatch(/arrêt non vérifiable/);
  });

  it("hors Linux : rien n'est tué", async () => {
    const { allowed, workDir, worktree } = mk();
    const b = base({ platform: "win32", readCwd: () => worktree });
    const r = await stopPreview({ ...b.args, allowedRoot: allowed, preview: { pid: 4242, worktree, workDir } });
    expect(b.kills).toEqual([]);
    expect(r.notes.join()).toMatch(/non vérifiable/);
  });

  it("pid ≤ 1 ou mort : aucun signal ; chemins hors du dossier de travail : conservés ; ne lève jamais", async () => {
    const { allowed, workDir, worktree } = mk();
    const b = base({ readCwd: () => worktree });
    await stopPreview({ ...b.args, allowedRoot: allowed, preview: { pid: 1, worktree, workDir } });
    expect(b.kills).toEqual([]);
    const outside = join(root, "ailleurs");
    mkdirSync(outside, { recursive: true });
    const r = await stopPreview({ ...b.args, allowedRoot: allowed, preview: { pid: 999999, worktree: outside, workDir: outside } });
    expect(existsSync(outside)).toBe(true);
    expect(r.notes.join()).toMatch(/hors du dossier/);
    await expect(stopPreview({ ...b.args, exec: async () => { throw new Error("x"); }, allowedRoot: allowed, preview: { pid: 5, worktree, workDir } })).resolves.toBeTruthy();
    await expect(stopPreview({ ...b.args, allowedRoot: allowed, preview: null })).resolves.toEqual({ notes: [] });
  });
});

describe("dossiers résultat", () => {
  it("garde les 5 derniers fichiers résultat", async () => {
    const dir = join(workRoot, "integration", "o__r");
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 8; i++) writeFileSync(join(dir, `resultat-2026-01-0${i + 1}.json`), "{}");
    await cycle();
    expect(readdirSync(dir).filter((f) => f.startsWith("resultat-"))).toHaveLength(5);
  });
});
