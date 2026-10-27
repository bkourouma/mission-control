/**
 * Tests d'intégration du relais en PARALLÈLE : cache git bare + un worktree par run, verrous de dépôt, nettoyage garanti,
 * nettoyage des orphelins, poussée limitée aux branches claude/…, emplacement annoncé.
 * Vrai git, faux gh / claude / dashboard (voir aussi relay-claude.test.mjs, dont les assistants sont recopiés ici).
 * Chaque test lance de vrais processus relais : les faux dorment peu (≈ 1,5 s) pour rester rapides.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readLock, tryAcquire } from "./relay/locks.mjs";
import { exec } from "./relay/proc.mjs";
import { addWorktree, ensureCache, worktreePath } from "./relay/worktrees.mjs";

const SCRIPT = fileURLToPath(new URL("./relay-claude.mjs", import.meta.url));
const TOKEN = "secret-token-xyz";
const REPO = "bkourouma/abracodabra";
const REPO_DIR = "bkourouma__abracodabra";

// ───────────────────────── faux gh / claude / git espion ─────────────────────────

const FAKE_GH = String.raw`
import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const a = process.argv.slice(2);
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ gh: a }) + "\n");
const is = (x, y) => a[0] === x && a[1] === y;
if (is("issue", "view")) {
  console.log(JSON.stringify({ number: Number(a[2]), title: "Corriger le bouton", body: "Le bouton ne répond plus.", author: { login: "bkourouma" }, state: "OPEN", url: "https://github.com/bkourouma/abracodabra/issues/" + a[2] }));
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

/** Modes : ok (rapide), pause (journal début/fin + ~1,5 s), slow (jusqu'à l'arrêt), error, crash. */
const FAKE_CLAUDE = String.raw`
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const opt = (n) => args[args.indexOf(n) + 1];
const mode = opt("--mode");
let prompt = "";
process.stdin.setEncoding("utf8");
for await (const c of process.stdin) prompt += c;
appendFileSync(opt("--log"), JSON.stringify({ claude: { cwd: process.cwd(), prompt } }) + "\n");
const journal = (t) => opt("--journal") && appendFileSync(opt("--journal"), JSON.stringify({ t, cwd: process.cwd(), at: Date.now() }) + "\n");
const emit = (o) => console.log(JSON.stringify(o));
emit({ type: "system", subtype: "init", model: "fake-model", cwd: process.cwd() });
if (mode === "slow") {
  for (let i = 0; i < 600; i++) {
    emit({ type: "assistant", message: { content: [{ type: "text", text: "travail " + i }] } });
    await new Promise((r) => setTimeout(r, 100));
  }
  process.exit(0);
}
if (mode === "crash") { console.error("Boom : non connecté"); process.exit(3); }
journal("start");
if (mode === "pause") await new Promise((r) => setTimeout(r, 1500));
if (mode !== "error") writeFileSync("a-propos-" + process.pid + ".txt", "À propos\n");
if (mode === "error") { emit({ type: "result", subtype: "error_max_turns", is_error: true }); journal("end"); process.exit(1); }
emit({ type: "result", subtype: "success", is_error: false, result: "J'ai ajouté la page.", total_cost_usd: 0.1, num_turns: 2 });
journal("end");
`;

/** git espion : journalise ses arguments (une ligne JSON) puis exécute le vrai git. */
const SPY_GIT = String.raw`
import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const a = process.argv.slice(2);
appendFileSync(process.env.GIT_SPY_LOG, JSON.stringify(a) + "\n");
const r = spawnSync("git", a, { stdio: "inherit" });
process.exit(r.status ?? 1);
`;

let root;
let fakeGh;
let fakeClaude;
let spyGit;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "relay-parallel-"));
  fakeGh = join(root, "fake-gh.mjs");
  fakeClaude = join(root, "fake-claude.mjs");
  spyGit = join(root, "spy-git.mjs");
  writeFileSync(fakeGh, FAKE_GH);
  writeFileSync(fakeClaude, FAKE_CLAUDE);
  writeFileSync(spyGit, SPY_GIT);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

// ───────────────────────── assistants ─────────────────────────

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let seq = 0;

/** Un dépôt « origin » neuf (branche main, un commit) + dossiers de travail (work/ et state/ voisins). */
function fresh(name = "case") {
  const dir = join(root, `${name}-${++seq}`);
  const origin = join(dir, "origin.git");
  const seed = join(dir, "seed");
  mkdirSync(dir);
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "clone", "-q", origin, seed);
  writeFileSync(join(seed, "README.md"), "# abracodabra\n");
  git(seed, "add", "-A");
  git(seed, "-c", "user.name=Seed", "-c", "user.email=seed@example.com", "commit", "-q", "-m", "Initial");
  git(seed, "push", "-q", "origin", "HEAD:refs/heads/main");
  const log = join(dir, "calls.log");
  writeFileSync(log, "");
  return {
    dir,
    origin,
    log,
    work: join(dir, "work"),
    locksDir: join(dir, "state", "locks"),
    mainSha: git(origin, "rev-parse", "main"),
    calls: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    branches: () => git(origin, "branch", "--list", "claude/*").split("\n").map((s) => s.replace(/^[*\s]+/, "")).filter(Boolean),
  };
}

async function startDashboard({ runs, stopWhen }) {
  const reports = [];
  const queue = [...runs];
  const server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return void res.writeHead(401).end("{}");
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url === "/api/ingest/runs/claim") return void res.end(JSON.stringify({ run: queue.shift() ?? null }));
      if (req.method === "POST" && /^\/api\/ingest\/runs\/[^/]+$/.test(req.url ?? "")) {
        const parsed = JSON.parse(body);
        reports.push(parsed);
        return void res.end(JSON.stringify({ ok: true, status: "RUNNING", stop: !!stopWhen?.(parsed, reports) }));
      }
      res.writeHead(404).end("{}");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { reports, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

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

/**
 * Lance un processus relais. `c` : le cas (origin, journal) ; `work` : WORK_ROOT (par défaut celui du cas) ;
 * `journal` : journal de début/fin de Claude partagé entre processus.
 */
function relay(c, dash, { mode = "ok", env = {}, work = c.work, journal = null } = {}) {
  return new Promise((resolveP) => {
    execFile(
      process.execPath,
      [SCRIPT],
      {
        env: {
          ...process.env,
          INGEST_TOKEN: TOKEN,
          DASHBOARD_URL: dash.url,
          GH_CMD: `node "${fakeGh}"`,
          CLAUDE_CMD: `node "${fakeClaude}" --mode ${mode} --log "${c.log}"${journal ? ` --journal "${journal}"` : ""}`,
          WORK_ROOT: work,
          FAKE_LOG: c.log,
          FAKE_ORIGIN: c.origin,
          MC_TRUSTED_AUTHORS: "",
          MC_STATE_DIR: "",
          MC_SLOT: "",
          MC_CLAUDE_MAX_PARALLEL: "8", // plusieurs processus relais simultanés : la limite propre au relais ne doit pas les écarter
          MC_REPO_LOCK_WAIT_MIN: "",
          ...env,
        },
        timeout: 90_000,
      },
      (err, stdout, stderr) => resolveP({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }),
    );
  });
}

const run = (id, extra = {}) => ({ id, repo: REPO, title: "Ajouter une page", body: "Une page simple.", issueNumber: null, defaultBranch: "main", ...extra });

/** Intervalles [début, fin] de Claude lus dans le journal partagé. */
function intervals(journal) {
  const rows = readFileSync(journal, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const byCwd = new Map();
  for (const r of rows) byCwd.set(r.cwd, { ...byCwd.get(r.cwd), [r.t]: r.at });
  return [...byCwd.values()].sort((x, y) => x.start - y.start);
}

/** Le jeton ne doit apparaître ni dans la sortie du relais ni dans les rapports reçus par le dashboard. */
function expectNoToken(r, ...dashes) {
  expect(r.stdout + r.stderr).not.toContain(TOKEN);
  for (const d of dashes) expect(JSON.stringify(d.reports)).not.toContain(TOKEN);
}

/** Nettoyage garanti : plus de worktree, plus de verrou wt-/repo-/cache-/slot-, plus de branche locale claude/*, plus de worktree enregistré. */
function expectClean({ work, locksDir }) {
  const wt = join(work, "wt");
  const keys = existsSync(wt) ? readdirSync(wt).flatMap((d) => readdirSync(join(wt, d))) : [];
  expect(keys, "dossiers de worktree restants").toEqual([]);
  const locks = existsSync(locksDir) ? readdirSync(locksDir).filter((f) => /^(wt|repo|cache|slot)-/.test(f)) : [];
  expect(locks, "verrous restants").toEqual([]);
  const cache = join(work, "cache", `${REPO_DIR}.git`);
  if (existsSync(cache)) {
    expect(git(cache, "branch", "--list", "claude/*"), "branches locales claude/*").toBe("");
    expect(git(cache, "worktree", "list").split("\n").filter(Boolean), "worktrees enregistrés").toHaveLength(1);
  }
}

const claudeLaunched = (c) => c.calls().some((x) => x.claude);

// ───────────────────────── scénarios ─────────────────────────

describe("relais en parallèle (intégration)", () => {
  it("1. deux dépôts différents en parallèle (même WORK_ROOT) : les runs de Claude se chevauchent", async () => {
    const a = fresh("depot-a");
    const b = fresh("depot-b");
    const shared = join(root, `shared-${++seq}`);
    const work = join(shared, "work");
    mkdirSync(shared);
    const journal = join(shared, "journal.log");
    writeFileSync(journal, "");
    const dashA = await startDashboard({ runs: [run("cmusPARA0001", { repo: "bkourouma/abra-a" })] });
    const dashB = await startDashboard({ runs: [run("cmusPARB0002", { repo: "bkourouma/abra-b" })] });
    try {
      const [ra, rb] = await Promise.all([relay(a, dashA, { mode: "pause", work, journal }), relay(b, dashB, { mode: "pause", work, journal })]);
      expect(ra.code, ra.stderr).toBe(0);
      expect(rb.code, rb.stderr).toBe(0);
      expect(finalStatus(dashA.reports)).toBe("SUCCESS");
      expect(finalStatus(dashB.reports)).toBe("SUCCESS");

      // Les deux intervalles de Claude se chevauchent : deux dépôts, deux runs réellement simultanés.
      const [x, y] = intervals(journal);
      expect(y.start, "le second Claude démarre avant la fin du premier").toBeLessThan(x.end);
      expect(x.start).toBeLessThan(y.end);

      // Chaque origine a sa branche, sa PR (gh pr create vers son dépôt) et un main intact.
      for (const [c, repo] of [[a, "bkourouma/abra-a"], [b, "bkourouma/abra-b"]]) {
        expect(c.branches()).toHaveLength(1);
        expect(git(c.origin, "rev-parse", "main")).toBe(c.mainSha);
        const pr = c.calls().find((k) => k.gh?.[0] === "pr" && k.gh[1] === "create");
        expect(pr?.gh).toEqual(expect.arrayContaining(["--repo", repo, "--base", "main", "--head", c.branches()[0]]));
        expect(existsSync(join(work, "cache", `${repo.replace("/", "__")}.git`, "HEAD"))).toBe(true);
      }
      expect(merged(dashA.reports).prUrl).toMatch(/\/pull\/\d+$/);
      expect(merged(dashB.reports).prUrl).toMatch(/\/pull\/\d+$/);

      // Pas de clone partagé historique dans WORK_ROOT : seulement cache/ et wt/.
      expect(readdirSync(work).sort()).toEqual(["cache", "wt"]);
      expectClean({ work, locksDir: join(shared, "state", "locks") });
      expectNoToken(ra, dashA, dashB);
      expectNoToken(rb);
    } finally {
      await Promise.all([dashA.close(), dashB.close()]);
    }
  }, 150_000);

  it("2. même dépôt, deux runs simultanés : le second attend le verrou, aucun chevauchement", async () => {
    const c = fresh("meme-depot");
    const journal = join(c.dir, "journal.log");
    writeFileSync(journal, "");
    const dash1 = await startDashboard({ runs: [run("cmusSAME0001")] });
    const dash2 = await startDashboard({ runs: [run("cmusSAME0002")] });
    try {
      const [r1, r2] = await Promise.all([relay(c, dash1, { mode: "pause", journal }), relay(c, dash2, { mode: "pause", journal })]);
      expect(r1.code, r1.stderr).toBe(0);
      expect(r2.code, r2.stderr).toBe(0);
      expect(finalStatus(dash1.reports)).toBe("SUCCESS");
      expect(finalStatus(dash2.reports)).toBe("SUCCESS");

      const [x, y] = intervals(journal);
      expect(y.start, "le second Claude attend la fin du premier").toBeGreaterThanOrEqual(x.end);

      // Le perdant a patienté en le disant au dashboard.
      expect([...logs(dash1.reports), ...logs(dash2.reports)].some((m) => m.startsWith("Dépôt occupé, en attente"))).toBe(true);

      // Deux branches distinctes (la seconde est suffixée), main intact, rien ne traîne.
      const branches = c.branches();
      expect(branches).toHaveLength(2);
      expect(new Set(branches).size).toBe(2);
      expect(git(c.origin, "rev-parse", "main")).toBe(c.mainSha);
      expectClean({ work: c.work, locksDir: c.locksDir });
      expectNoToken(r1, dash1, dash2);
      expectNoToken(r2);
    } finally {
      await Promise.all([dash1.close(), dash2.close()]);
    }
  }, 150_000);

  describe("3. verrou de dépôt", () => {
    const lockName = `repo-${REPO_DIR}`;

    it("tenu, attente dépassée / libéré pendant l'attente / pid mort / arrêt demandé", async () => {
      const dead = fresh("verrou-mort");
      const busy = fresh("verrou-tenu");
      const freed = fresh("verrou-libere");
      const stopped = fresh("verrou-arret");
      const dashBusy = await startDashboard({ runs: [run("cmusLOCK0001")] });
      const dashFreed = await startDashboard({ runs: [run("cmusLOCK0002")] });
      const dashDead = await startDashboard({ runs: [run("cmusLOCK0003")] });
      const dashStop = await startDashboard({ runs: [run("cmusLOCK0004")], stopWhen: () => true });
      // Verrous vivants (notre propre pid) ; le verrou « mort » porte un pid qui n'existe pas.
      const lockBusy = tryAcquire(busy.locksDir, lockName, { info: { runId: "autre-run", repo: REPO } });
      const lockFreed = tryAcquire(freed.locksDir, lockName, { info: { runId: "autre-run", repo: REPO } });
      const lockStop = tryAcquire(stopped.locksDir, lockName, { info: { runId: "autre-run", repo: REPO } });
      tryAcquire(dead.locksDir, lockName, { pid: 2147483000, info: { runId: "run-mort", repo: REPO } });
      expect(lockBusy.acquired && lockFreed.acquired && lockStop.acquired).toBe(true);
      setTimeout(() => lockFreed.release(), 1500);
      try {
        const [rBusy, rFreed, rDead, rStop] = await Promise.all([
          relay(busy, dashBusy, { env: { MC_REPO_LOCK_WAIT_MIN: "0.05" } }),
          relay(freed, dashFreed, { env: { MC_REPO_LOCK_WAIT_MIN: "0.5" } }),
          relay(dead, dashDead, { env: { MC_REPO_LOCK_WAIT_MIN: "0.5" } }),
          relay(stopped, dashStop, { env: { MC_REPO_LOCK_WAIT_MIN: "1" } }),
        ]);

        // Dépôt occupé : échec explicite, Claude jamais lancé, rien poussé, le verrou de l'autre intact.
        expect(rBusy.code, rBusy.stderr).toBe(0);
        expect(finalStatus(dashBusy.reports)).toBe("FAILED");
        expect(merged(dashBusy.reports).error).toContain("dépôt occupé");
        expect(claudeLaunched(busy)).toBe(false);
        expect(busy.branches()).toEqual([]);
        expect(existsSync(join(busy.work, "cache"))).toBe(false);
        expect(readLock(busy.locksDir, lockName)).toMatchObject({ pid: process.pid, runId: "autre-run" });

        // Verrou libéré pendant l'attente : le run démarre et réussit.
        expect(rFreed.code, rFreed.stderr).toBe(0);
        expect(finalStatus(dashFreed.reports)).toBe("SUCCESS");
        expect(logs(dashFreed.reports).some((m) => m.startsWith("Dépôt occupé, en attente"))).toBe(true);
        expect(freed.branches()).toHaveLength(1);
        expectClean({ work: freed.work, locksDir: freed.locksDir });

        // Verrou d'un processus mort : repris sans attendre.
        expect(rDead.code, rDead.stderr).toBe(0);
        expect(finalStatus(dashDead.reports)).toBe("SUCCESS");
        expect(dead.branches()).toHaveLength(1);
        expectClean({ work: dead.work, locksDir: dead.locksDir });

        // Arrêt demandé pendant l'attente : STOPPED, ni worktree ni Claude.
        expect(rStop.code, rStop.stderr).toBe(0);
        expect(finalStatus(dashStop.reports)).toBe("STOPPED");
        expect(claudeLaunched(stopped)).toBe(false);
        expect(stopped.branches()).toEqual([]);
        expect(existsSync(join(stopped.work, "wt"))).toBe(false);
        expect(readLock(stopped.locksDir, lockName)).toMatchObject({ pid: process.pid });

        for (const [r, d] of [[rBusy, dashBusy], [rFreed, dashFreed], [rDead, dashDead], [rStop, dashStop]]) expectNoToken(r, d);
      } finally {
        lockBusy.release();
        lockFreed.release();
        lockStop.release();
        await Promise.all([dashBusy.close(), dashFreed.close(), dashDead.close(), dashStop.close()]);
      }
    }, 150_000);
  });

  it("3bis. porteur vivant à longue durée déclarée (ex. correction locale PR_FIX) : le run du dashboard attend la libération au lieu d'échouer", async () => {
    const lockName = `repo-${REPO_DIR}`;
    const c = fresh("verrou-attente-longue");
    const dash = await startDashboard({ runs: [run("cmusLONG0001")] });
    // Porteur vivant (notre pid), récent, qui déclare 45 + 10 min : jamais périmé pendant le test. Aucun MC_REPO_LOCK_WAIT_MIN : plafond par défaut (60 min).
    const holder = tryAcquire(c.locksDir, lockName, { staleMs: 55 * 60_000, info: { kind: "PR_FIX", runId: "fix-pr8-a1", repo: REPO } });
    expect(holder.acquired).toBe(true);
    const started = Date.now();
    setTimeout(() => holder.release(), 2000);
    try {
      const r = await relay(c, dash);
      expect(r.code, r.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("SUCCESS");
      expect(Date.now() - started).toBeGreaterThanOrEqual(2000);
      const waiting = logs(dash.reports).filter((m) => m.startsWith("Dépôt occupé, en attente"));
      expect(waiting).toHaveLength(1);
      expect(waiting[0]).toContain("fix-pr8-a1");
      expect(c.branches()).toHaveLength(1);
      expectClean(c);
      expectNoToken(r, dash);
    } finally {
      holder.release();
      await dash.close();
    }
  }, 150_000);

  it("4. nettoyage garanti après succès, échec de Claude, plantage, arrêt demandé et délai dépassé", async () => {
    const cases = {
      succes: { mode: "ok", status: "SUCCESS" },
      echec: { mode: "error", status: "FAILED" },
      plantage: { mode: "crash", status: "FAILED" },
      arret: { mode: "slow", status: "STOPPED", stopWhen: (p) => (p.events ?? []).some((e) => e.type === "assistant") },
      delai: { mode: "slow", status: "FAILED", env: { MC_CLAUDE_MAX_MINUTES: "0.03" } },
    };
    const entries = await Promise.all(
      Object.entries(cases).map(async ([name, spec]) => {
        const c = fresh(`nettoyage-${name}`);
        const dash = await startDashboard({ runs: [run(`cmusCLN${name.slice(0, 3)}01`)], stopWhen: spec.stopWhen });
        const r = await relay(c, dash, { mode: spec.mode, env: spec.env });
        await dash.close();
        return [name, { c, dash, r, spec }];
      }),
    );
    for (const [name, { c, dash, r, spec }] of entries) {
      expect(r.code, `${name} : ${r.stderr}`).toBe(0);
      expect(finalStatus(dash.reports), name).toBe(spec.status);
      // Le délai très court peut tomber avant que le faux Claude ait écrit quoi que ce soit : on ne l'exige pas pour ce cas.
      if (name !== "delai") expect(claudeLaunched(c), `${name} : Claude lancé`).toBe(true);
      expectClean(c);
      expect(git(c.origin, "rev-parse", "main")).toBe(c.mainSha);
      if (spec.status !== "SUCCESS") expect(c.branches(), `${name} : rien n'est poussé`).toEqual([]);
      expectNoToken(r, dash);
    }
    expect(merged(entries.find(([n]) => n === "delai")[1].dash.reports).error).toContain("délai");
  }, 150_000);

  it("5. orphelins nettoyés au démarrage ; un worktree dont le verrou est tenu reste en place", async () => {
    const c = fresh("orphelins");
    mkdirSync(c.work, { recursive: true });
    // Cache + deux vrais worktrees (sans verrou, comme après un plantage), puis un dossier d'analyse SEO abandonné.
    const cache = join(c.work, "cache", `${REPO_DIR}.git`);
    mkdirSync(join(c.work, "cache"), { recursive: true });
    git(c.dir, "clone", "-q", "--bare", c.origin, cache);
    const g = { exec, git: ["git"], gh: ["gh-inutile"], workRoot: c.work, repo: REPO };
    await ensureCache(g);
    const orphan = await addWorktree({ ...g, key: "orphelin1", branch: "claude/issue-98", startPoint: "refs/remotes/origin/main" });
    const live = await addWorktree({ ...g, key: "vivant1", branch: "claude/issue-99", startPoint: "refs/remotes/origin/main" });
    expect(orphan).toBe(worktreePath(c.work, REPO, "orphelin1"));
    const seo = join(c.work, "seo-orphelin");
    mkdirSync(join(seo, "pages"), { recursive: true });
    writeFileSync(join(seo, "dossier.json"), "{}");
    const lock = tryAcquire(c.locksDir, `wt-${REPO_DIR}-vivant1`, { info: { runId: "vivant1" } });
    expect(lock.acquired).toBe(true);
    const dash = await startDashboard({ runs: [] });
    try {
      const r = await relay(c, dash);
      expect(r.code, r.stderr).toBe(0);
      expect(existsSync(orphan)).toBe(false);
      expect(existsSync(seo)).toBe(false);
      expect(r.stdout).toContain("Worktree orphelin supprimé");
      expect(r.stdout).toContain("orphelin1");
      expect(r.stdout).toContain("Dossier d'analyse SEO orphelin supprimé : seo-orphelin");
      // Le worktree tenu par un processus vivant n'est pas touché (dossier, enregistrement git, branche).
      expect(existsSync(join(live, ".git"))).toBe(true);
      expect(git(cache, "worktree", "list")).toContain("vivant1");
      expect(git(cache, "branch", "--list", "claude/*")).toContain("claude/issue-99");
      expect(git(cache, "branch", "--list", "claude/*")).not.toContain("claude/issue-98");
      expect(dash.reports).toEqual([]);
      expectNoToken(r, dash);
    } finally {
      lock.release();
      await dash.close();
    }
  }, 150_000);

  describe("6-8. poussée, emplacement et ancien clone partagé (un run espionné)", () => {
    let c;
    let spyLog;
    let sentinel;
    let result;
    let dash;
    beforeAll(async () => {
      c = fresh("espion");
      spyLog = join(c.dir, "git-spy.log");
      sentinel = join(c.work, REPO_DIR, "SENTINELLE.txt");
      writeFileSync(spyLog, "");
      // Ancien clone partagé préexistant : il ne doit être ni utilisé, ni modifié, ni supprimé.
      mkdirSync(join(c.work, REPO_DIR), { recursive: true });
      writeFileSync(sentinel, "ne pas toucher");
      dash = await startDashboard({ runs: [run("cmusSPY00001")] });
      result = await relay(c, dash, { env: { GIT_CMD: `node "${spyGit}"`, GIT_SPY_LOG: spyLog, MC_SLOT: "2", MC_CLAUDE_MAX_PARALLEL: "3" } });
    }, 150_000);
    afterAll(async () => dash?.close());

    const spied = () => readFileSync(spyLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

    it("6. jamais de poussée sur la branche par défaut, refspec HEAD:refs/heads/claude/…, aucune option dangereuse", () => {
      expect(result.code, result.stderr).toBe(0);
      expect(finalStatus(dash.reports)).toBe("SUCCESS");
      const calls = spied();
      expect(calls.length).toBeGreaterThan(5);

      const pushes = calls.filter((a) => a.includes("push"));
      expect(pushes).toEqual([["push", "origin", "HEAD:refs/heads/claude/issue-7"]]);
      for (const a of calls) {
        expect(a).not.toContain("--no-verify");
        expect(a).not.toContain("--force-with-lease");
        // `--force` / `-f` n'existent que pour retirer un worktree local (`worktree remove --force`), jamais pour une poussée.
        if (a.includes("--force") || a.includes("-f")) expect(a.slice(a.indexOf("worktree"), a.indexOf("worktree") + 2)).toEqual(["worktree", "remove"]);
        if (a.includes("push")) expect(a.join(" ")).not.toMatch(/refs\/heads\/main|:main\b|--force|\s-f\b|\+/);
      }
      // Côté origine : main n'a pas bougé, seule la branche claude/ existe.
      expect(git(c.origin, "rev-parse", "main")).toBe(c.mainSha);
      expect(c.branches()).toEqual(["claude/issue-7"]);
      expectClean(c);
      expectNoToken(result, dash);
    });

    it("6bis. un run PR_FIX dont la branche est main est refusé, sans lancer Claude", async () => {
      const c2 = fresh("prfix-main");
      const prFix = {
        id: "cmusFIX00001",
        kind: "PR_FIX",
        repo: REPO,
        branch: "main",
        prNumber: 8,
        prUrl: "https://github.com/bkourouma/abracodabra/pull/8",
        defaultBranch: "main",
        attempt: 1,
        maxAttempts: 2,
        title: "Correction de la CI",
        failures: [{ name: "lint", url: "https://example.com/job/1", logTail: "erreur de lint" }],
      };
      const d = await startDashboard({ runs: [prFix] });
      try {
        const r = await relay(c2, d);
        expect(r.code, r.stderr).toBe(0);
        expect(finalStatus(d.reports)).toBe("FAILED");
        expect(merged(d.reports).error).toContain("branche refusée");
        expect(claudeLaunched(c2)).toBe(false);
        expect(c2.branches()).toEqual([]);
        expect(git(c2.origin, "rev-parse", "main")).toBe(c2.mainSha);
        expect(existsSync(join(c2.work, "cache"))).toBe(false);
        expectNoToken(r, d);
      } finally {
        await d.close();
      }
    }, 150_000);

    it("7. l'emplacement MC_SLOT=2 sur MC_CLAUDE_MAX_PARALLEL=3 est annoncé dans les événements du run", () => {
      expect(logs(dash.reports)).toContain("Emplacement 2/3");
    });

    it("8. l'ancien clone partagé n'est ni utilisé, ni modifié, ni supprimé", () => {
      expect(readFileSync(sentinel, "utf8")).toBe("ne pas toucher");
      expect(readdirSync(join(c.work, REPO_DIR))).toEqual(["SENTINELLE.txt"]);
      expect(readdirSync(c.work).sort()).toEqual([REPO_DIR, "cache", "wt"]);
      // Aucun appel git du relais n'a visé ce dossier.
      expect(spied().some((a) => a.some((x) => String(x).replace(/\\/g, "/").endsWith(`/work/${REPO_DIR}`)))).toBe(false);
    });
  });
});

