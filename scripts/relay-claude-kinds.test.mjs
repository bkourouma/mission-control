// Tests d'intégration des types de runs du relais (SUPERVISEUR, PR_FIX, demandes de correction locales, boucle pr-follow → relais).
// Vrai git (origines locales), faux gh / claude / dashboard : aucun réseau réel. Les assistants sont ceux de relay-claude.test.mjs, adaptés.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readConfig, runFromFixRequest } from "./relay-claude.mjs";
import { tryAcquire } from "./relay/locks.mjs";
import { main as prFollow } from "./relay/pr-follow.mjs";
import { enqueueFixRequest, listFixRequests, listPrs, loadPr, recordOpenedPr, savePr } from "./relay/state.mjs";

const SCRIPT = fileURLToPath(new URL("./relay-claude.mjs", import.meta.url));
const TOKEN = "secret-token-xyz";
const AGENT = "agent-secret-zzz";
const GH_SECRET = "gh-secret-qqq";
const REPO = "bkourouma/abracodabra";
const REPO_DIR = "bkourouma__abracodabra";
const PR_URL = "https://github.com/bkourouma/abracodabra/pull/8";

// ───────────────────────── faux gh / faux claude ─────────────────────────

const FAKE_GH = String.raw`
import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const a = process.argv.slice(2);
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ gh: a }) + "\n");
const is = (x, y) => a[0] === x && a[1] === y;
if (is("issue", "view")) {
  console.log(JSON.stringify({ number: Number(a[2]), title: "Corriger le bouton", body: "Le bouton Enregistrer ne répond plus.", author: { login: "bkourouma" }, state: "OPEN", url: "https://github.com/bkourouma/abracodabra/issues/" + a[2] }));
} else if (is("issue", "create")) console.log("https://github.com/bkourouma/abracodabra/issues/7");
else if (is("issue", "comment")) {}
else if (is("repo", "clone")) {
  const sep = a.indexOf("--");
  execFileSync("git", ["clone", "-q", ...(sep >= 0 ? a.slice(sep + 1) : []), process.env.FAKE_ORIGIN, a[3]]);
}
else if (is("repo", "view")) console.log("main");
else if (is("pr", "create")) console.log("https://github.com/bkourouma/abracodabra/pull/8");
else if (a[0] === "api") console.log("bkourouma");
else { console.error("gh factice : commande inconnue " + a.join(" ")); process.exit(2); }
`;

// Modes : ok (a-propos.txt), nochange, lockonly (seul package-lock.json réécrit), error, crash, secret (.env en plus), slow, fixfile (fichier au nom unique : plusieurs
// tentatives successives modifient vraiment la branche), race (un tiers pousse sur la branche d'origine avant la fin de Claude).
// Options : --sleep <ms> (pause avant de travailler), --origin <chemin> et --branch <nom> (mode race).
const FAKE_CLAUDE = String.raw`
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
const args = process.argv.slice(2);
const opt = (n, d = "") => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const mode = opt("--mode");
let prompt = "";
process.stdin.setEncoding("utf8");
for await (const c of process.stdin) prompt += c;
const g = (...a) => { try { return execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
appendFileSync(opt("--log"), JSON.stringify({ claude: { args, cwd: process.cwd(), prompt, envKeys: Object.keys(process.env), subagentModel: process.env.CLAUDE_CODE_SUBAGENT_MODEL ?? null, head: g("rev-parse", "HEAD"), branch: g("branch", "--show-current") } }) + "\n");
const emit = (o) => console.log(JSON.stringify(o));
emit({ type: "system", subtype: "init", model: "fake-model", cwd: process.cwd() });
if (opt("--sleep")) await new Promise((r) => setTimeout(r, Number(opt("--sleep"))));
if (mode === "slow") {
  for (let i = 0; i < 600; i++) {
    emit({ type: "assistant", message: { content: [{ type: "text", text: "travail " + i }] } });
    await new Promise((r) => setTimeout(r, 100));
  }
  process.exit(0);
}
if (mode === "crash") { console.error("Boom : non connecté"); process.exit(3); }
if (mode === "race") {
  const tmp = mkdtempSync(join(tmpdir(), "relay-tiers-"));
  const w = join(tmp, "w");
  execFileSync("git", ["clone", "-q", "-b", opt("--branch"), opt("--origin"), w], { stdio: "ignore" });
  writeFileSync(join(w, "tiers.txt"), "commit d'un tiers\n");
  execFileSync("git", ["-C", w, "add", "-A"]);
  execFileSync("git", ["-C", w, "-c", "user.name=Tiers", "-c", "user.email=tiers@example.com", "commit", "-q", "-m", "Commit du tiers"]);
  execFileSync("git", ["-C", w, "push", "-q", "origin", "HEAD:refs/heads/" + opt("--branch")], { stdio: "ignore" });
  rmSync(tmp, { recursive: true, force: true });
}
emit({ type: "assistant", message: { content: [{ type: "text", text: "Je travaille." }] } });
const unique = mode === "fixfile" || mode === "race";
if (mode !== "nochange" && mode !== "error" && mode !== "lockonly") writeFileSync(unique ? "fix-" + Date.now() + "-" + Math.floor(Math.random() * 1e6) + ".txt" : "a-propos.txt", "À propos\n");
if (mode === "secret") writeFileSync(".env", "TOKEN=abcdef123456\n");
if (mode === "lockonly") writeFileSync("package-lock.json", "{}\n");
if (mode === "error") { emit({ type: "result", subtype: "error_max_turns", is_error: true }); process.exit(1); }
emit({ type: "result", subtype: "success", is_error: false, result: mode === "nochange" ? "Rien à changer." : "Travail terminé.", total_cost_usd: 0.1, num_turns: 3 });
`;

// Faux gh de pr-follow (relevé des PR) : lit data.json à côté de lui.
const FAKE_FOLLOW_GH = String.raw`
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(dir, "data.json"), "utf8"));
const args = process.argv.slice(2);
appendFileSync(join(dir, "calls.log"), args.join(" ") + "\n");
const arg = (name) => args[args.indexOf(name) + 1];
if (args[0] === "pr" && args[1] === "list") {
  const repo = arg("--repo");
  if (!data.prs[repo]) { process.stderr.write("gh: Could not resolve to a Repository (HTTP 404)\n"); process.exit(1); }
  process.stdout.write(JSON.stringify(data.prs[repo]));
} else if (args[0] === "run" && args[1] === "view") {
  const log = data.logs?.[args[2]];
  if (log === undefined) { process.stderr.write("gh: run not found\n"); process.exit(1); }
  process.stdout.write(log);
} else { process.stderr.write("commande inconnue\n"); process.exit(1); }
`;

let root;
let fakeGh;
let fakeClaude;
let fakeFollowGh;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "relay-kinds-"));
  fakeGh = join(root, "fake-gh.mjs");
  fakeClaude = join(root, "fake-claude.mjs");
  fakeFollowGh = join(root, "fake-follow-gh.mjs");
  writeFileSync(fakeGh, FAKE_GH);
  writeFileSync(fakeClaude, FAKE_CLAUDE);
  writeFileSync(fakeFollowGh, FAKE_FOLLOW_GH);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

// ───────────────────────── assistants ─────────────────────────

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ID = ["-c", "user.name=Seed", "-c", "user.email=seed@example.com"];
let seq = 0;

/** Un dépôt « origin » neuf (branche main avec un commit) + dossiers de travail. */
function fresh() {
  const dir = join(root, `case-${++seq}`);
  const origin = join(dir, "origin.git");
  const seed = join(dir, "seed");
  mkdirSync(dir);
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "clone", "-q", origin, seed);
  writeFileSync(join(seed, "README.md"), "# abracodabra\n");
  git(seed, "add", "-A");
  git(seed, ...ID, "commit", "-q", "-m", "Initial");
  git(seed, "push", "-q", "origin", "HEAD:refs/heads/main");
  const log = join(dir, "calls.log");
  writeFileSync(log, "");
  return {
    dir,
    origin,
    seed,
    log,
    work: join(dir, "work"),
    state: join(dir, "state"),
    mainSha: git(origin, "rev-parse", "main"),
    calls: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    claudeCalls: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.claude).map((x) => x.claude),
    branches: () => git(origin, "branch", "--list", "claude/*").split("\n").map((s) => s.replace(/^[*\s]+/, "")).filter(Boolean),
    sha: (branch) => git(origin, "rev-parse", branch),
  };
}

/** Crée sur l'origine une branche existante, d'un commit en avance sur main (la PR d'un run précédent). Rend son SHA. */
function prepareBranch(c, branch) {
  git(c.seed, "checkout", "-q", "-B", "prep", c.mainSha);
  writeFileSync(join(c.seed, `feature-${branch.replace(/[^a-z0-9]/gi, "-")}.txt`), "travail de la PR\n");
  git(c.seed, "add", "-A");
  git(c.seed, ...ID, "commit", "-q", "-m", `Travail de ${branch}`);
  git(c.seed, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
  return c.sha(branch);
}

async function startDashboard({ runs = [], stopWhen } = {}) {
  const reports = [];
  const queue = [...runs];
  const server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return void res.writeHead(401).end("{}");
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Connection", "close"); // pas de connexion gardée ouverte : le relais attend parfois longtemps entre deux appels
      if (req.method === "POST" && req.url === "/api/ingest/runs/claim") return void res.end(JSON.stringify({ run: queue.shift() ?? null }));
      const m = /^\/api\/ingest\/runs\/([^/]+)$/.exec(req.url ?? "");
      if (req.method === "POST" && m) {
        const parsed = { ...JSON.parse(body), __run: m[1] };
        reports.push(parsed);
        return void res.end(JSON.stringify({ ok: true, status: "RUNNING", stop: !!stopWhen?.(parsed, reports) }));
      }
      res.writeHead(404).end("{}");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { reports, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

const forRun = (reports, id) => reports.filter((r) => r.__run === id);
const events = (reports) => reports.flatMap((r) => r.events ?? []);
const logs = (reports) => events(reports).filter((e) => e.type === "log").map((e) => e.message);
const merged = (reports) =>
  Object.assign(
    {},
    ...reports.map((r) => {
      const rest = { ...r };
      delete rest.events;
      return rest;
    }),
  );
const finalStatus = (reports) => reports.map((r) => r.status).filter(Boolean).at(-1);

/** Lance le relais (processus). `extra` : options de la commande claude factice. `dash` : { url } suffit. */
function relay(c, dash, { mode = "ok", extra = "", env = {} } = {}) {
  return new Promise((resolveP) => {
    execFile(
      process.execPath,
      [SCRIPT],
      {
        env: {
          ...process.env,
          INGEST_TOKEN: TOKEN,
          AGENT_TOKEN: AGENT,
          GH_TOKEN: GH_SECRET,
          DASHBOARD_URL: dash.url,
          APP_URL: "https://dash.example.com",
          GH_CMD: `node "${fakeGh}"`,
          CLAUDE_CMD: `node "${fakeClaude}" --mode ${mode} --log "${c.log}" ${extra}`,
          WORK_ROOT: c.work,
          FAKE_LOG: c.log,
          FAKE_ORIGIN: c.origin,
          MC_TRUSTED_AUTHORS: "",
          MC_SLOT: "",
          ...env,
        },
        timeout: 200_000,
      },
      (err, stdout, stderr) => resolveP({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }),
    );
  });
}

/** Garanties communes : aucun secret ni dans les sorties, ni dans les rapports, ni chez Claude ; main intact ; ni worktree ni verrou restant. */
function expectClean(c, r, dash) {
  const secrets = [TOKEN, AGENT, GH_SECRET];
  const everything = `${r.stdout}\n${r.stderr}\n${JSON.stringify(dash?.reports ?? [])}\n${readFileSync(c.log, "utf8")}`;
  for (const s of secrets) expect(everything, `fuite de ${s}`).not.toContain(s);
  expect(git(c.origin, "rev-parse", "main")).toBe(c.mainSha);
  const wt = join(c.work, "wt");
  expect(existsSync(wt) ? readdirSync(wt).flatMap((d) => readdirSync(join(wt, d))) : []).toEqual([]);
  const locks = join(c.state, "locks");
  expect(existsSync(locks) ? readdirSync(locks) : []).toEqual([]);
}

/** Valeurs qui suivent un drapeau de claude jusqu'au drapeau suivant. */
const flagValues = (args, flag) => {
  const out = [];
  for (let i = args.indexOf(flag) + 1; i > 0 && i < args.length && !args[i].startsWith("--"); i++) out.push(args[i]);
  return out;
};

const FORBIDDEN_ENV = /INGEST_TOKEN|AGENT_TOKEN|GH_|FAKE_|OPENCLAW|CLAUDE_WEB|TOKEN/;

// ───────────────────────── runs ─────────────────────────

const SUP_ID = "cmsup-abc123XYZ";
const SUP_BRANCH = "claude/superviseur-123XYZ";
const SUP_RUN = { id: SUP_ID, kind: "SUPERVISEUR", repo: REPO, title: "Refondre la page d'accueil", body: "Mission à découper.", issueNumber: null, defaultBranch: "main" };
const ISSUE_RUN = { id: "cmusOLD0002", repo: REPO, title: "Issue n°5", body: "", issueNumber: 5, defaultBranch: "main" };
const FAILURES = [{ name: "test", url: "https://github.com/o/r/actions/runs/123/job/4", logTail: "Error: attendu 2, reçu 3" }];
const fixRun = (over = {}) => ({
  id: "cmusFIX0004",
  kind: "PR_FIX",
  repo: REPO,
  branch: "claude/issue-7",
  prNumber: 8,
  prUrl: PR_URL,
  defaultBranch: "main",
  attempt: 1,
  maxAttempts: 2,
  title: "Correction de la CI de la PR n°8",
  failures: FAILURES,
  ...over,
});

// Chaque test a son propre dépôt, ses dossiers et son dashboard : ils s'exécutent en parallèle (lancer git est lent sous Windows).
describe.concurrent("types de runs du relais", () => {
// ───────────────────────── 1 · SUPERVISEUR ─────────────────────────

describe("SUPERVISEUR", () => {
  it("bout en bout : issue, branche claude/superviseur-…, PR, outils Task/Agent, budget, modèle, environnement sans secret ", async () => {
    const c = fresh();
    const dash = await startDashboard({ runs: [SUP_RUN] });
    try {
      const r = await relay(c, dash);
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(forRun(dash.reports, SUP_ID))).toBe("SUCCESS");
      expect(merged(forRun(dash.reports, SUP_ID))).toMatchObject({ issueNumber: 7, branch: SUP_BRANCH, prUrl: PR_URL });

      expect(c.branches()).toEqual([SUP_BRANCH]);
      expect(git(c.origin, "ls-tree", "-r", "--name-only", SUP_BRANCH).split("\n")).toEqual(["README.md", "a-propos.txt"]);
      const calls = c.calls();
      expect(calls.find((x) => x.gh?.[0] === "issue" && x.gh[1] === "create").gh).toEqual(expect.arrayContaining(["--repo", REPO, "--title", "Refondre la page d'accueil"]));
      expect(calls.find((x) => x.gh?.[0] === "pr" && x.gh[1] === "create").gh).toEqual(expect.arrayContaining(["--head", SUP_BRANCH, "--base", "main"]));

      const [sup] = c.claudeCalls();
      expect(sup.cwd.replace(/\\/g, "/")).toContain(`/work/wt/${REPO_DIR}/`);
      expect(sup.branch).toBe(SUP_BRANCH);
      const allowed = flagValues(sup.args, "--allowedTools");
      expect(allowed).toEqual(expect.arrayContaining(["Task", "Agent", "Edit", "Write"]));
      const denied = flagValues(sup.args, "--disallowedTools");
      expect(denied).toEqual(expect.arrayContaining(["Bash(git push:*)", "Bash(docker:*)", "Bash(ssh:*)", "Bash(*--force*)", "Bash(*--no-verify*)", "Write(**/.env)", "Edit(**/.env)", "Read(**/.env)", "WebFetch"]));
      expect(sup.args).toEqual(expect.arrayContaining(["--max-budget-usd", "5", "--model", "claude-sonnet-5-5", "--permission-mode", "acceptEdits"]));
      expect(sup.subagentModel).toBe("claude-sonnet-5-5");
      expect(sup.envKeys.join(",")).not.toMatch(FORBIDDEN_ENV);
      // Le relais a reçu ces jetons dans son environnement (voir relay()) : aucun n'arrive chez Claude.
      expect(sup.envKeys).not.toContain("AGENT_TOKEN");
      expect(sup.envKeys).not.toContain("GH_TOKEN");
      expect(sup.envKeys).not.toContain("INGEST_TOKEN");
      expect(sup.prompt).toMatch(/orchestrateur/);
      expect(sup.prompt).toMatch(/sous-agents/);
      expect(sup.prompt).toMatch(/fichiers DISJOINTS/i);
      expect(sup.prompt).toContain("maxSubagents = 3");
      expect(sup.prompt).toContain("Issue n°7 : Refondre la page d'accueil");

      expect(loadPr(c.state, REPO, 8)).toMatchObject({ branch: SUP_BRANCH, runId: SUP_ID, issueNumber: 7 });
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("run ISSUE de comparaison : ni Task ni Agent, budget 5, pas de modèle de sous-agents ; fiche de PR enregistrée (repo, numéro, branche, run, issue, fix NONE)", async () => {
    const c = fresh();
    const dash = await startDashboard({ runs: [ISSUE_RUN] });
    try {
      const r = await relay(c, dash);
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("SUCCESS");
      const [issue] = c.claudeCalls();
      expect(issue.branch).toBe("claude/issue-5");
      expect(flagValues(issue.args, "--allowedTools")).not.toContain("Task");
      expect(flagValues(issue.args, "--allowedTools")).not.toContain("Agent");
      expect(issue.args).toEqual(expect.arrayContaining(["--max-budget-usd", "5"]));
      expect(issue.subagentModel).toBeNull();
      expect(issue.envKeys.join(",")).not.toMatch(FORBIDDEN_ENV);
      const fiches = listPrs(c.state);
      expect(fiches).toHaveLength(1);
      expect(fiches[0]).toMatchObject({ repo: REPO, number: 8, url: PR_URL, branch: "claude/issue-5", runId: "cmusOLD0002", issueNumber: 5, fix: { attempts: 0, state: "NONE" } });
      expect(existsSync(join(c.state, "prs", `${REPO_DIR}-8.json`))).toBe(true);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("limites du superviseur (budget, sous-agents) prises en compte, MC_CLAUDE_MAX_MINUTES sans effet ; un .env créé par Claude est écarté du commit", async () => {
    const c = fresh();
    const dash = await startDashboard({ runs: [SUP_RUN] });
    try {
      // Claude met 3 s : avec MC_CLAUDE_MAX_MINUTES=0.02 (1,2 s) un run ISSUE serait arrêté, pas le superviseur (45 min).
      const r = await relay(c, dash, { mode: "secret", extra: "--sleep 3000", env: { MC_SUPERVISOR_MAX_BUDGET_USD: "7", MC_SUPERVISOR_MAX_SUBAGENTS: "2", MC_CLAUDE_MAX_MINUTES: "0.02" } });
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("SUCCESS");
      const [sup] = c.claudeCalls();
      expect(sup.args).toEqual(expect.arrayContaining(["--max-budget-usd", "7"]));
      expect(sup.prompt).toContain("maxSubagents = 2");
      expect(readConfig({ MC_CLAUDE_MAX_MINUTES: "0.02" }).limits.SUPERVISEUR.maxMs).toBe(45 * 60_000);
      // Sous-agents : bornés à 3 au plus (et 1 au moins), le budget n'a pas de borne.
      expect(readConfig({ MC_SUPERVISOR_MAX_SUBAGENTS: "9" }).limits.SUPERVISEUR.maxSubagents).toBe(3);
      expect(readConfig({ MC_SUPERVISOR_MAX_SUBAGENTS: "2" }).limits.SUPERVISEUR.maxSubagents).toBe(2);
      // Le fichier .env créé par Claude est écarté du commit, comme pour une ISSUE.
      expect(git(c.origin, "ls-tree", "-r", "--name-only", SUP_BRANCH).split("\n")).toEqual(["README.md", "a-propos.txt"]);
      expect(logs(dash.reports).some((m) => /Fichiers sensibles écartés.*\.env/.test(m))).toBe(true);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("MC_SUPERVISOR_MAX_MINUTES dépassé : Claude est arrêté, échec « délai », rien n'est poussé", async () => {
    const c = fresh();
    const dash = await startDashboard({ runs: [SUP_RUN] });
    try {
      const started = Date.now();
      const r = await relay(c, dash, { mode: "slow", env: { MC_SUPERVISOR_MAX_MINUTES: "0.02" } });
      expect(r.code, r.stderr).toBe(0);
      expect(Date.now() - started).toBeLessThan(55_000); // Claude aurait tourné 60 s
      expect(finalStatus(dash.reports)).toBe("FAILED");
      expect(merged(dash.reports).error).toMatch(/délai/);
      expect(c.branches()).toEqual([]);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);
});

// ───────────────────────── 3 · PR_FIX demandé par le dashboard ─────────────────────────

describe("PR_FIX (demande du dashboard)", () => {
  it("Claude travaille sur la branche existante de la PR, le commit est poussé dessus (sans force), aucune PR n'est créée", async () => {
    const c = fresh();
    const before = prepareBranch(c, "claude/issue-7");
    const dash = await startDashboard({ runs: [fixRun()] });
    try {
      const r = await relay(c, dash, { mode: "fixfile" });
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("SUCCESS");
      expect(merged(dash.reports)).toMatchObject({ branch: "claude/issue-7" });

      const claude = c.claudeCalls()[0];
      expect(claude.cwd.replace(/\\/g, "/")).toContain(`/work/wt/${REPO_DIR}/`);
      expect(claude.branch).toBe("claude/issue-7");
      expect(claude.head).toBe(before); // le worktree part de origin/claude/issue-7
      expect(claude.prompt).toContain("pull request n°8");
      expect(claude.prompt).toContain("tentative 1 sur 2");
      const iOpen = claude.prompt.indexOf("===== JOURNAUX DE CI =====");
      const iLog = claude.prompt.indexOf("Error: attendu 2, reçu 3");
      const iClose = claude.prompt.indexOf("===== FIN DES JOURNAUX DE CI =====");
      expect(iOpen).toBeGreaterThan(-1);
      expect(iLog).toBeGreaterThan(iOpen);
      expect(iClose).toBeGreaterThan(iLog);
      expect(flagValues(claude.args, "--allowedTools")).not.toContain("Task");
      expect(claude.args).toEqual(expect.arrayContaining(["--max-budget-usd", "3"]));
      expect(claude.envKeys.join(",")).not.toMatch(FORBIDDEN_ENV);

      // Un commit de plus, historique linéaire (l'ancien SHA est ancêtre), aucune autre branche, aucune PR.
      const after = c.sha("claude/issue-7");
      expect(after).not.toBe(before);
      expect(() => git(c.origin, "merge-base", "--is-ancestor", before, after)).not.toThrow();
      expect(git(c.origin, "rev-list", "--count", `${before}..${after}`)).toBe("1");
      expect(git(c.origin, "rev-list", "--merges", "--count", `${before}..${after}`)).toBe("0");
      expect(git(c.origin, "log", "-1", "--format=%s", after)).toMatch(/^Correction de la CI \(PR #8, tentative 1\)/);
      expect(c.branches()).toEqual(["claude/issue-7"]);
      expect(c.calls().some((x) => x.gh?.[0] === "pr")).toBe(false);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("branche absente, main, master ou hors claude/ : échec sans lancer Claude ; Claude qui ne corrige rien : échec « rien corrigé », branche intacte", async () => {
    const c = fresh();
    const before = prepareBranch(c, "claude/issue-7");
    const runs = [
      fixRun({ id: "cmusABSENT01", branch: "claude/issue-99" }),
      fixRun({ id: "cmusMAIN0002", branch: "main" }),
      fixRun({ id: "cmusMASTER003", branch: "master" }),
      fixRun({ id: "cmusFEAT0004", branch: "feature/x" }),
      fixRun({ id: "cmusNOCHG005" }), // branche valide, mais Claude ne change rien
    ];
    const dash = await startDashboard({ runs });
    try {
      const r = await relay(c, dash, { mode: "nochange" });
      expect(r.code, r.stderr).toBe(0);
      for (const run of runs) expect(finalStatus(forRun(dash.reports, run.id)), run.id).toBe("FAILED");
      expect(merged(forRun(dash.reports, "cmusABSENT01")).error).toMatch(/n'existe plus/);
      for (const id of ["cmusMAIN0002", "cmusMASTER003", "cmusFEAT0004"]) expect(merged(forRun(dash.reports, id)).error, id).toMatch(/branche refusée/);
      expect(merged(forRun(dash.reports, "cmusNOCHG005")).error).toMatch(/rien corrigé/);
      expect(c.claudeCalls()).toHaveLength(1); // seul le dernier run a lancé Claude
      expect(c.branches()).toEqual(["claude/issue-7"]);
      expect(c.sha("claude/issue-7")).toBe(before);
      expect(c.calls().some((x) => x.gh?.[0] === "pr")).toBe(false);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("correction qui ne réécrit que le fichier de verrouillage : remis en l'état, échec « rien corrigé », branche intacte", async () => {
    const c = fresh();
    const before = prepareBranch(c, "claude/issue-7");
    const dash = await startDashboard({ runs: [fixRun()] });
    try {
      const r = await relay(c, dash, { mode: "lockonly" });
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("FAILED");
      expect(merged(dash.reports).error).toMatch(/rien corrigé/);
      expect(logs(dash.reports).some((m) => /Fichiers de verrouillage remis en l'état.*package-lock\.json/.test(m))).toBe(true);
      expect(c.sha("claude/issue-7")).toBe(before);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("le distant a avancé pendant le travail : la poussée échoue (pas de force), la branche garde le commit du tiers", async () => {
    const c = fresh();
    const before = prepareBranch(c, "claude/issue-7");
    const dash = await startDashboard({ runs: [fixRun()] });
    try {
      const r = await relay(c, dash, { mode: "race", extra: `--origin "${c.origin}" --branch claude/issue-7` });
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("FAILED");
      expect(merged(dash.reports).error).toMatch(/git push/);
      const head = c.sha("claude/issue-7");
      expect(head).not.toBe(before);
      expect(git(c.origin, "log", "-1", "--format=%an|%s", head)).toBe("Tiers|Commit du tiers");
      expect(git(c.origin, "rev-list", "--count", `${before}..${head}`)).toBe("1");
      expect(git(c.origin, "ls-tree", "-r", "--name-only", head)).not.toMatch(/^fix-/m);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);
});

// ───────────────────────── 4 · demandes de correction locales ─────────────────────────

/** Branche d'origine + fiche de PR (fix QUEUED, tentative 1) + demande déposée. */
function localFix(c, { number = 8, branch = "claude/issue-7", createdAt = "2026-10-27T10:00:00.000Z", attempt = 1, repo = REPO, prepare = true, context } = {}) {
  const sha = prepare ? prepareBranch(c, branch) : null;
  recordOpenedPr(c.state, { repo, number, url: `https://github.com/${repo}/pull/${number}`, branch, runId: "cmusOLD0002", issueNumber: 7 });
  const pr = loadPr(c.state, repo, number);
  savePr(c.state, { ...pr, fix: { ...pr.fix, attempts: attempt, state: "QUEUED", forSha: "sha-rouge" } });
  const { id } = enqueueFixRequest(c.state, {
    repo,
    number,
    url: pr.url,
    branch,
    baseBranch: "main",
    headSha: "sha-rouge",
    attempt,
    maxAttempts: 2,
    createdAt,
    failures: FAILURES,
    ...(context ? { context } : {}),
  });
  return { sha, id };
}

describe("demandes de correction locales", () => {
  it("dashboard sans run : la demande est traitée, branche poussée, demande supprimée, fiche SUCCEEDED, rien envoyé au dashboard", async () => {
    const c = fresh();
    const { sha: before } = localFix(c);
    const dash = await startDashboard();
    try {
      const r = await relay(c, dash, { mode: "fixfile" });
      expect(r.code, r.stderr).toBe(0);
      expect(dash.reports).toEqual([]); // aucun POST /api/ingest/runs/:id
      const after = c.sha("claude/issue-7");
      expect(after).not.toBe(before);
      expect(git(c.origin, "rev-list", "--count", `${before}..${after}`)).toBe("1");
      expect(listFixRequests(c.state)).toEqual([]);
      expect(loadPr(c.state, REPO, 8).fix).toMatchObject({ state: "SUCCEEDED", attempts: 1, forSha: "sha-rouge", lastError: null });
      expect(c.claudeCalls()[0].prompt).toContain("Error: attendu 2, reçu 3");
      expect(c.calls().some((x) => x.gh?.[0] === "pr")).toBe(false);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("échec de Claude : fiche FAILED avec lastError, demande supprimée quand même, rien poussé", async () => {
    const c = fresh();
    const { sha: before } = localFix(c);
    const dash = await startDashboard();
    try {
      const r = await relay(c, dash, { mode: "error" });
      expect(r.code, r.stderr).toBe(0);
      expect(loadPr(c.state, REPO, 8).fix).toMatchObject({ state: "FAILED", attempts: 1, forSha: "sha-rouge" });
      expect(loadPr(c.state, REPO, 8).fix.lastError).toMatch(/error_max_turns/);
      expect(listFixRequests(c.state)).toEqual([]);
      expect(c.sha("claude/issue-7")).toBe(before);
      expect(dash.reports).toEqual([]);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("MC_PR_FIX_MAX_ATTEMPTS=0 : la demande reste en place, Claude n'est jamais lancé", async () => {
    const c = fresh();
    const { id } = localFix(c, { prepare: false });
    const dash = await startDashboard();
    try {
      const r = await relay(c, dash, { mode: "fixfile", env: { MC_PR_FIX_MAX_ATTEMPTS: "0" } });
      expect(r.code, r.stderr).toBe(0);
      expect(listFixRequests(c.state).map((x) => x.id)).toEqual([id]);
      expect(c.claudeCalls()).toEqual([]);
      expect(loadPr(c.state, REPO, 8).fix.state).toBe("QUEUED");
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("dépôt verrouillé par un run vivant : la demande est conservée, rien n'est lancé, code 0", async () => {
    const c = fresh();
    const { id, sha: before } = localFix(c);
    const dash = await startDashboard();
    const locksDir = join(c.state, "locks");
    const lock = tryAcquire(locksDir, `repo-${REPO_DIR}`, { staleMs: 3_600_000, info: { kind: "ISSUE", runId: "autre-run", staleMs: 3_600_000 } });
    expect(lock.acquired).toBe(true);
    try {
      const r = await relay(c, dash, { mode: "fixfile" });
      expect(r.code, r.stderr).toBe(0);
      expect(r.stdout).toMatch(/dépôt occupé/);
      expect(listFixRequests(c.state).map((x) => x.id)).toEqual([id]);
      expect(c.claudeCalls()).toEqual([]);
      expect(c.sha("claude/issue-7")).toBe(before);
      expect(readdirSync(locksDir)).toEqual([`repo-${REPO_DIR}.lock`]); // le verrou de l'autre n'a pas été touché
      lock.release();
      expectClean(c, r, dash);
    } finally {
      lock.release();
      await dash.close();
    }
  }, 240_000);

  it("deux demandes valides traitées dans l'ordre de createdAt (pas des noms de fichier) ; une demande de branche invalide (main) est supprimée avec un message", async () => {
    const c = fresh();
    localFix(c, { number: 8, branch: "claude/issue-8", createdAt: "2026-10-27T12:00:00.000Z" }); // plus récente, nom de fichier plus petit
    localFix(c, { number: 9, branch: "claude/issue-9", createdAt: "2026-10-27T09:00:00.000Z" }); // plus ancienne
    localFix(c, { number: 10, branch: "main", createdAt: "2026-10-27T08:00:00.000Z", prepare: false }); // invalide
    const dash = await startDashboard();
    try {
      const r = await relay(c, dash, { mode: "fixfile" });
      expect(r.code, r.stderr).toBe(0);
      expect(c.claudeCalls().map((x) => x.branch)).toEqual(["claude/issue-9", "claude/issue-8"]);
      expect(r.stderr).toMatch(/supprimée : dépôt ou branche invalide/);
      // La fiche de la PR de la demande invalide passe en FAILED avec une raison ; tentatives et SHA ne sont pas touchés.
      expect(loadPr(c.state, REPO, 10).fix).toMatchObject({ state: "FAILED", attempts: 1, forSha: "sha-rouge" });
      expect(loadPr(c.state, REPO, 10).fix.lastError).toMatch(/demande de correction refusée.*invalide/);
      expect(listFixRequests(c.state)).toEqual([]);
      expect(loadPr(c.state, REPO, 8).fix.state).toBe("SUCCEEDED");
      expect(loadPr(c.state, REPO, 9).fix.state).toBe("SUCCEEDED");
      expect(c.branches().sort()).toEqual(["claude/issue-8", "claude/issue-9"]); // rien n'est poussé pour la demande invalide
      expect(dash.reports).toEqual([]);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("dashboard injoignable : la demande locale est quand même traitée, code de sortie 1", async () => {
    const c = fresh();
    const { sha: before } = localFix(c);
    const dash = { url: "http://127.0.0.1:1", reports: [] };
    const r = await relay(c, dash, { mode: "fixfile" });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/dashboard injoignable/);
    expect(c.sha("claude/issue-7")).not.toBe(before);
    expect(listFixRequests(c.state)).toEqual([]);
    expect(loadPr(c.state, REPO, 8).fix.state).toBe("SUCCEEDED");
    expectClean(c, r, dash);
  }, 240_000);
});

// ───────────────────────── 6 · boucle pr-follow → relais ─────────────────────────

describe("boucle pr-follow → relais (relance de CI bornée à 2)", () => {
  const FOLLOW_REPO = "o/r";
  const failedCheck = { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/o/r/actions/runs/123/job/4" };
  const rawPr = (sha) => ({
    number: 8,
    url: "https://github.com/o/r/pull/8",
    title: "Corrige X",
    headRefName: "claude/issue-7",
    baseRefName: "main",
    headRefOid: sha,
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
    statusCheckRollup: [failedCheck],
    isCrossRepository: false,
    author: { login: "claude" },
  });

  /** Dashboard factice qui répond 404 sur la route de suivi des PR (pas encore déployée) et enregistre ce qu'il reçoit. */
  async function startStatusStub() {
    const seen = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        seen.push({ url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
        res.writeHead(404, { "Content-Type": "application/json", Connection: "close" }).end("{}");
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
  }

  it("CI rouge → demande → correction poussée → nouvelle CI rouge → 2e correction → 3e cycle : plus de demande, EXHAUSTED / FAILED", async () => {
    const c = fresh();
    const base = prepareBranch(c, "claude/issue-7");
    const ghDir = join(c.dir, "follow-gh");
    mkdirSync(ghDir);
    writeFileSync(join(ghDir, "fake-gh.mjs"), FAKE_FOLLOW_GH);
    const setSha = (sha) => writeFileSync(join(ghDir, "data.json"), JSON.stringify({ prs: { [FOLLOW_REPO]: [rawPr(sha)] }, logs: { 123: "Error: attendu 2, reçu 3" } }));
    const status = await startStatusStub();
    const dash = await startDashboard();
    const out = [];
    const cycle = async (sha) => {
      setSha(sha);
      status.seen.length = 0;
      const code = await prFollow({
        argv: [],
        env: {
          GH_CMD: `"${process.execPath}" "${join(ghDir, "fake-gh.mjs")}"`,
          WORK_ROOT: c.work,
          MC_STATE_DIR: c.state,
          MC_PR_FOLLOW_REPOS: FOLLOW_REPO,
          AGENT_TOKEN: AGENT,
          DASHBOARD_URL: status.url,
        },
        log: (m) => out.push(String(m)),
        logError: (m) => out.push(String(m)),
      });
      expect(code).toBe(0);
      const posts = status.seen.filter((s) => s.url === "/api/seo/superviseur/pr-status");
      expect(posts).toHaveLength(1);
      expect(posts[0].auth).toBe(`Bearer ${AGENT}`);
      return posts[0].body.pullRequests[0];
    };
    const relayOnce = async () => {
      const r = await relay(c, dash, { mode: "fixfile" });
      expect(r.code, r.stderr).toBe(0);
      return r;
    };
    try {
      // Cycle 1 : CI rouge sur sha1 → demande de correction (tentative 1/2).
      const pr1 = await cycle("sha1");
      expect(pr1.fix).toMatchObject({ attempts: 1, maxAttempts: 2, state: "QUEUED" });
      const requests = listFixRequests(c.state);
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ repo: FOLLOW_REPO, number: 8, branch: "claude/issue-7", attempt: 1, headSha: "sha1" });
      expect(requests[0].failures[0].logTail).toContain("attendu 2, reçu 3");
      let r = await relayOnce();
      expect(loadPr(c.state, FOLLOW_REPO, 8).fix).toMatchObject({ state: "SUCCEEDED", attempts: 1, forSha: "sha1" });
      expect(listFixRequests(c.state)).toEqual([]);
      const afterFirst = c.sha("claude/issue-7");
      expect(git(c.origin, "rev-list", "--count", `${base}..${afterFirst}`)).toBe("1");

      // Cycle 2 : la CI est de nouveau rouge sur un nouveau commit → tentative 2/2.
      const pr2 = await cycle("sha2");
      expect(pr2.fix).toMatchObject({ attempts: 2, state: "QUEUED" });
      expect(listFixRequests(c.state).map((x) => x.attempt)).toEqual([2]);
      r = await relayOnce();
      expect(loadPr(c.state, FOLLOW_REPO, 8).fix).toMatchObject({ state: "SUCCEEDED", attempts: 2, forSha: "sha2" });
      const afterSecond = c.sha("claude/issue-7");
      expect(git(c.origin, "rev-list", "--count", `${afterFirst}..${afterSecond}`)).toBe("1");
      expect(() => git(c.origin, "merge-base", "--is-ancestor", base, afterSecond)).not.toThrow();

      // Cycle 3 : encore rouge sur sha3, mais les 2 tentatives sont épuisées → plus de demande, FAILED côté dashboard.
      const pr3 = await cycle("sha3");
      expect(listFixRequests(c.state)).toEqual([]);
      expect(pr3.fix).toMatchObject({ attempts: 2, maxAttempts: 2, state: "EXHAUSTED" });
      expect(pr3.status).toBe("FAILED");
      expect(loadPr(c.state, FOLLOW_REPO, 8).fix.state).toBe("EXHAUSTED");
      r = await relayOnce();
      expect(c.claudeCalls()).toHaveLength(2); // le relais n'a plus rien à corriger
      expect(c.sha("claude/issue-7")).toBe(afterSecond);
      expect(dash.reports).toEqual([]);
      expect(out.join("\n")).not.toContain(AGENT);
      expect(c.branches()).toEqual(["claude/issue-7"]);
      expectClean(c, r, dash);
    } finally {
      await status.close();
      await dash.close();
    }
  }, 240_000);
});

describe("contexte « integration » des corrections", () => {
  it("runFromFixRequest : context integration transmis, titre adapté ; sinon rien", () => {
    const cfg = readConfig({});
    const req = { repo: REPO, number: 8, attempt: 1, maxAttempts: 2, branch: "claude/issue-7", baseBranch: "main", failures: [] };
    const ci = runFromFixRequest(req, cfg);
    expect(ci.title).toBe("Correction de la CI de la PR n°8");
    expect("context" in ci).toBe(false);
    expect("context" in runFromFixRequest({ ...req, context: "ci" }, cfg)).toBe(false);
    expect("context" in runFromFixRequest({ ...req, context: "n'importe quoi" }, cfg)).toBe(false);
    const integ = runFromFixRequest({ ...req, context: "integration" }, cfg);
    expect(integ).toMatchObject({ context: "integration", title: "Correction de l'intégration de la PR n°8", kind: "PR_FIX" });
  });

  it("demande locale integration : la consigne parle d'intégration, la branche est poussée", async () => {
    const c = fresh();
    const { sha: before } = localFix(c, { context: "integration" });
    const dash = await startDashboard();
    try {
      const r = await relay(c, dash, { mode: "fixfile" });
      expect(r.code, r.stderr).toBe(0);
      const prompt = c.claudeCalls()[0].prompt;
      expect(prompt).toContain("L'intégration de cette PR avec « main » a échoué");
      expect(prompt).toContain("===== DÉTAILS D'INTÉGRATION =====");
      expect(prompt).toContain("PAS le droit de lancer `git merge`");
      expect(prompt).not.toContain("JOURNAUX DE CI");
      expect(c.sha("claude/issue-7")).not.toBe(before);
      expect(listFixRequests(c.state)).toEqual([]);
      expectClean(c, r, dash);
    } finally {
      await dash.close();
    }
  }, 240_000);

  it("run PR_FIX du dashboard avec context integration : consigne d'intégration", async () => {
    const c = fresh();
    prepareBranch(c, "claude/issue-7");
    const dash = await startDashboard({ runs: [fixRun({ context: "integration" })] });
    try {
      const r = await relay(c, dash, { mode: "fixfile" });
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("SUCCESS");
      expect(c.claudeCalls()[0].prompt).toContain("L'intégration de cette PR avec « main » a échoué");
    } finally {
      await dash.close();
    }
  }, 240_000);
});
});
