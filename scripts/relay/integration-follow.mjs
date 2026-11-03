#!/usr/bin/env node
/**
 * Étape « intégration » du relais : pour chaque dépôt suivi, regroupe les PR `claude/*` toutes vertes dans la branche
 * d'intégration (`claude/integration`) avec scripts/integration/integrate.mjs, qui construit et teste le site en local,
 * puis note le verdict dans <STATE_DIR>/integrations/<dépôt>.json (lu par pr-follow.mjs pour le dashboard).
 *
 * Ce script ne fusionne rien et ne pousse rien lui-même : seul integrate.mjs pousse, et seulement la branche d'intégration.
 * Un verdict NEEDS_FIX dépose des demandes de correction (fix-requests/, contexte « integration »), dans la limite des
 * tentatives par PR.
 *
 * Variables d'environnement (en plus de celles de pr-follow : WORK_ROOT, MC_STATE_DIR, GH_CMD, MC_PR_FOLLOW_REPOS,
 * INGEST_TOKEN + DASHBOARD_URL pour la liste des dépôts, MC_PR_FIX_MAX_ATTEMPTS) :
 *   GIT_CMD                           commande git (défaut « git »)
 *   MC_INTEGRATION_ENABLED            0/false/off/non : ne fait rien (défaut 1)
 *   MC_INTEGRATION_BRANCH             branche d'intégration, obligatoirement « claude/… » (défaut claude/integration)
 *   MC_INTEGRATION_KEEP_RUNNING       1 : le site reste en marche après le test (défaut 0)
 *   MC_INTEGRATION_MAX_PER_CYCLE      dépôts intégrés au plus par cycle, 1..5 (défaut 2)
 *   MC_INTEGRATION_ALLOW_NO_CI        1 : une PR sans aucun contrôle CI est considérée verte (défaut 0)
 *   MC_INTEGRATION_FAILED_RETRY_MIN   minutes avant un nouvel essai d'un verdict FAILED sans changement (défaut 60)
 *   MC_INTEGRATION_FAILED_MAX_RETRIES nouveaux essais au plus (défaut 3)
 *   MC_INTEGRATION_TOTAL_MIN          plafond d'un passage d'integrate.mjs (défaut 30) ; délai de grâce de 5 min en plus
 *   MC_INTEGRATE_SCRIPT               chemin de integrate.mjs (défaut ../integration/integrate.mjs)
 *   MC_INTEGRATION_WORK_ROOT          dossier de travail de l'intégration (défaut <WORK_ROOT>/integration)
 *
 * Verrous : « integration-follow » (un cycle à la fois) et « repo-<dépôt> » (jamais deux travaux sur un même dépôt).
 * Options : --dry-run (n'écrit rien, n'exécute rien) · --repo owner/name. Sortie : 0 ; 2 = mauvais usage ou configuration.
 *
 * Node >= 20, aucune dépendance. Appels sans shell.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildEntry, childEnv, cleanNote, isSafeBaseBranch, lotSignature, maskSecrets, outcomeFromRun, parseConfig, planFixRequests, selectLot, shouldRun } from "./integration-follow-lib.mjs";
import { isPidAlive, tryAcquire } from "./locks.mjs";
import { normalizePr, PR_JSON_FIELDS } from "./pr-follow-lib.mjs";
import { exec as defaultExec, killTree, REPO_RE, shortError, splitCommand } from "./proc.mjs";
import { enqueueFixRequest, fixRequestId, listIntegrations, listPrs, loadIntegration, loadPr, recordOpenedPr, removeIntegration, savePr, stateDir, saveIntegration } from "./state.mjs";
import { cachePath, ensureCache, repoDirName } from "./worktrees.mjs";

const DEFAULT_URL = "http://127.0.0.1:3200";
const HTTP_TIMEOUT_MS = 30_000;
const GH_TIMEOUT_MS = 60_000;
const LOCK_STALE_MS = 15 * 60_000;
const REPO_LOCK_MARGIN_MS = 15 * 60_000;
const KILL_GRACE_MS = 20_000;
const KEEP_RESULT_FILES = 5;
export const DEFAULT_SCRIPT = fileURLToPath(new URL("../integration/integrate.mjs", import.meta.url));

/** Arguments → { dryRun, repo } ou { error }. */
export function parseArgs(argv) {
  const opts = { dryRun: false, repo: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--repo" || a.startsWith("--repo=")) {
      const v = a === "--repo" ? argv[++i] : a.slice("--repo=".length);
      if (!v || !REPO_RE.test(v)) return { error: "--repo attend « proprietaire/depot »." };
      opts.repo = v;
    } else return { error: `Option inconnue : ${a} (options : --dry-run, --repo proprietaire/depot).` };
  }
  return opts;
}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inside = (parent, child) => {
  const p = resolve(parent);
  const c = resolve(child);
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep);
};

// ───────────────────────── processus d'intégration ─────────────────────────

/**
 * Lance integrate.mjs sans shell. Ne rejette jamais : { code, resultFile, timedOut, stderrTail }.
 * Délai dépassé : SIGTERM au groupe de processus, SIGKILL 20 s plus tard. La sortie standard est ignorée (le résultat est lu dans le fichier).
 */
export function runIntegrate({ script, args, env, timeoutMs, killGraceMs = KILL_GRACE_MS }) {
  const i = args.indexOf("--out");
  const resultFile = i >= 0 ? args[i + 1] : null;
  return new Promise((resolveP) => {
    let stderr = "";
    let timedOut = false;
    let child;
    try {
      child = spawn(process.execPath, [script, ...args], { env, stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    } catch (e) {
      resolveP({ code: -1, resultFile, timedOut: false, stderrTail: String(e?.message ?? e) });
      return;
    }
    child.stderr.setEncoding("utf8").on("data", (d) => {
      stderr = (stderr + d).slice(-8192);
    });
    let hard;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child, "SIGTERM");
      hard = setTimeout(() => killTree(child, "SIGKILL"), killGraceMs);
    }, timeoutMs);
    const done = (code, tail) => {
      clearTimeout(timer);
      clearTimeout(hard);
      resolveP({ code, resultFile, timedOut, stderrTail: tail ?? stderr });
    };
    child.on("error", (e) => done(-1, String(e?.message ?? e)));
    child.on("close", (code) => done(code ?? -1));
  });
}

/**
 * Arrête le site laissé en marche par un passage précédent, puis supprime son worktree et son dossier de travail.
 * Ne tue le groupe de processus que sous Linux et si /proc/<pid>/cwd pointe dans le worktree. Ne lève jamais.
 * @returns {Promise<{notes:string[]}>}
 */
export async function stopPreview({ preview, exec, git, cacheDir, allowedRoot, platform = process.platform, readCwd = (pid) => readlinkSync(`/proc/${pid}/cwd`), kill = (pid, sig) => process.kill(pid, sig), alive = isPidAlive, sleep = realSleep, waitMs = 5000 }) {
  const notes = [];
  try {
    if (!preview || typeof preview !== "object") return { notes };
    const pid = preview.pid;
    const worktree = typeof preview.worktree === "string" && preview.worktree ? resolve(preview.worktree) : null;
    if (Number.isInteger(pid) && pid > 1 && alive(pid)) {
      let verified = false;
      if (platform === "linux" && worktree) {
        try {
          verified = inside(worktree, String(readCwd(pid)).replace(/ \(deleted\)$/, ""));
        } catch {
          verified = false;
        }
      }
      if (verified) {
        try {
          kill(-pid, "SIGTERM");
          for (let t = 0; t < waitMs && alive(pid); t += 250) await sleep(250);
          if (alive(pid)) kill(-pid, "SIGKILL");
        } catch {
          /* déjà arrêté */
        }
      } else notes.push("arrêt non vérifiable : le site laissé en marche n'a pas été arrêté");
    }
    if (worktree && allowedRoot && inside(allowedRoot, worktree)) {
      if (cacheDir) await exec(git, ["-C", cacheDir, "worktree", "remove", "--force", worktree], { timeoutMs: GH_TIMEOUT_MS });
      rmSync(worktree, { recursive: true, force: true });
    } else if (worktree) notes.push("worktree hors du dossier de travail : conservé");
    const workDir = typeof preview.workDir === "string" && preview.workDir ? resolve(preview.workDir) : null;
    if (workDir && allowedRoot && workDir !== resolve(allowedRoot) && inside(allowedRoot, workDir)) rmSync(workDir, { recursive: true, force: true });
    if (cacheDir) await exec(git, ["-C", cacheDir, "worktree", "prune"], { timeoutMs: GH_TIMEOUT_MS });
  } catch (e) {
    notes.push(`nettoyage du site incomplet : ${cleanNote(e?.message ?? e, 120)}`);
  }
  return { notes };
}

/** Anciens fichiers résultat d'un dépôt : on garde les plus récents. Ne lève jamais. */
function pruneResults(dir) {
  try {
    const files = readdirSync(dir).filter((f) => /^resultat-.*\.json$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP_RESULT_FILES))) rmSync(join(dir, f), { force: true });
  } catch {
    /* sans importance */
  }
}

const readResult = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// ───────────────────────── point d'entrée ─────────────────────────

/** Point d'entrée testable : renvoie le code de sortie. */
export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  log = console.log,
  logError = console.error,
  fetchImpl = globalThis.fetch,
  exec = defaultExec,
  now = Date.now,
  runIntegrate: run = runIntegrate,
  stopPreview: stop = stopPreview,
} = {}) {
  const opts = parseArgs(argv);
  if (opts.error) {
    logError(opts.error);
    return 2;
  }
  const secrets = [env.AGENT_TOKEN, env.INGEST_TOKEN, env.GH_TOKEN, env.CLAUDE_CODE_OAUTH_TOKEN, env.ANTHROPIC_API_KEY].map((s) => (s ?? "").trim()).filter(Boolean);
  const redact = (s) => maskSecrets(secrets.reduce((acc, t) => acc.split(t).join("***"), String(s)));
  const out = (m) => log(redact(m));
  const err = (m) => logError(redact(m));

  const workRoot = env.WORK_ROOT || join(homedir(), "mc-claude", "work");
  const cfg = parseConfig(env, { script: DEFAULT_SCRIPT, workRoot: join(workRoot, "integration") });
  if (cfg.error) {
    err(cfg.error);
    return 2;
  }
  if (!cfg.enabled) {
    out("Intégration désactivée (MC_INTEGRATION_ENABLED=0) : rien à faire.");
    return 0;
  }
  const ghParts = splitCommand(env.GH_CMD || "gh");
  const gitParts = splitCommand(env.GIT_CMD || "git");
  if (ghParts.length === 0 || gitParts.length === 0) {
    err("GH_CMD ou GIT_CMD est vide.");
    return 2;
  }
  const dir = stateDir(env, workRoot);
  const ctx = { opts, env, cfg, out, err, fetchImpl, exec, run, stop, ghParts, gitParts, dir, workRoot, now, secrets };

  let lock = null;
  if (!opts.dryRun) {
    const staleMs = cfg.maxPerCycle * cfg.timeoutMs + LOCK_STALE_MS;
    lock = tryAcquire(join(dir, "locks"), "integration-follow", { staleMs, info: { kind: "integration-follow" } });
    if (!lock.acquired) {
      out("integration-follow déjà en cours, on saute");
      return 0;
    }
  }
  try {
    return await cycle(ctx);
  } finally {
    lock?.release();
  }
}

/** Dépôts à examiner : --repo, sinon MC_PR_FOLLOW_REPOS ∪ fiches des PR ∪ fiches d'intégration ∪ liste du dashboard. */
async function discoverRepos({ opts, env, dir, fetchImpl, out }) {
  const set = new Set();
  if (opts.repo) set.add(opts.repo);
  else {
    for (const r of String(env.MC_PR_FOLLOW_REPOS ?? "").split(",")) if (r.trim()) set.add(r.trim());
    for (const pr of listPrs(dir)) set.add(pr.repo);
    for (const e of listIntegrations(dir)) set.add(e.repo);
    const token = (env.INGEST_TOKEN ?? "").trim();
    if (token && typeof fetchImpl === "function") {
      try {
        const base = (env.DASHBOARD_URL || DEFAULT_URL).replace(/\/+$/, "");
        const res = await fetchImpl(`${base}/api/ingest/repos`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
        if (res.ok) for (const r of (await res.json())?.repos ?? []) if (typeof r === "string") set.add(r);
      } catch {
        /* facultatif */
      }
    }
  }
  return [...set].filter((r) => {
    if (REPO_RE.test(r)) return true;
    out(`${r} : ignoré (nom invalide)`);
    return false;
  });
}

async function cycle(ctx) {
  const { opts, cfg, out, exec, ghParts, dir, now } = ctx;
  const repos = await discoverRepos(ctx);
  if (repos.length === 0) {
    out("Aucun dépôt à examiner (MC_PR_FOLLOW_REPOS, --repo ou PR déjà suivies).");
    return 0;
  }
  let launched = 0;
  for (const repo of repos) {
    // Relevé des PR OUVERTES uniquement (--state open, limite 200) : avec « --state all --limit 100 », une vieille PR ouverte et rouge
    // pouvait sortir de l'ensemble examiné et le lot être déclaré prêt à tort. Les PR fermées/fusionnées ne servent à rien ici.
    const r = await exec(ghParts, ["pr", "list", "--repo", repo, "--state", "open", "--limit", "200", "--json", PR_JSON_FIELDS], { timeoutMs: GH_TIMEOUT_MS });
    let list;
    try {
      if (r.code !== 0) throw new Error(shortError(r.stderr, ...ctx.secrets));
      list = JSON.parse(r.stdout || "[]");
      if (!Array.isArray(list)) throw new Error("réponse gh inattendue");
    } catch (e) {
      out(`${repo} : ignoré (${cleanNote(e.message, 160)})`);
      continue;
    }
    const prs = list
      .filter((raw) => String(raw?.state).toUpperCase() === "OPEN")
      .map((raw) => normalizePr({ raw, repo, tracked: loadPr(dir, repo, raw.number), maxAttempts: cfg.maxAttempts }))
      .filter(Boolean);
    const lot = selectLot({ prs, integrationBranch: cfg.integrationBranch, allowNoCi: cfg.allowNoCi });
    for (const n of lot.notes) out(`${repo} : ${n}`);
    const entry = loadIntegration(dir, repo);

    try {
      if (lot.empty) {
        await retire(ctx, repo, entry);
        continue;
      }
      const label = lot.eligible.map((p) => `#${p.number}`).join(", ");
      if (!lot.ready) {
        out(`${repo} : lot non prêt (${lot.blocked.map((b) => `PR #${b.pr} : ${b.reason}`).join(" ; ")})`);
        continue;
      }
      const baseSha = await baseCommit(ctx, repo, lot.base);
      if (!baseSha) {
        out(`${repo} : ignoré (commit de la branche ${lot.base} illisible), repris au prochain cycle`);
        continue;
      }
      const signature = lotSignature(lot.eligible, lot.base, baseSha);
      const decision = shouldRun({ entry, signature, now: now(), retryMin: cfg.retryMin, maxRetries: cfg.maxRetries });
      if (!decision.run) {
        out(`${repo} : rien à faire (${decision.reason})`);
        continue;
      }
      if (launched >= cfg.maxPerCycle) {
        out(`${repo} : reporté au prochain cycle (${cfg.maxPerCycle} intégration(s) déjà lancée(s) ce cycle)`);
        continue;
      }
      if (opts.dryRun) {
        out(`${repo} : intégration serait lancée (PR ${label} ; ${decision.reason}) (dry-run)`);
        launched++;
        continue;
      }
      if (await integrate(ctx, { repo, lot, signature, decision, entry, label })) launched++;
    } catch (e) {
      ctx.err(`${repo} : erreur inattendue (${cleanNote(e?.message ?? e, 200)})`);
    }
  }
  if (opts.dryRun) out("Bilan (dry-run) : rien exécuté, rien écrit.");
  return 0;
}

/**
 * Commit actuel de la branche de base (lecture seule, gh api), ou null. Un échec saute le dépôt pour ce cycle : sans le
 * commit, la signature changerait d'un cycle à l'autre et relancerait le lot à chaque fois.
 */
async function baseCommit({ exec, ghParts }, repo, base) {
  if (!isSafeBaseBranch(base)) return null;
  const r = await exec(ghParts, ["api", `repos/${repo}/branches/${base}`, "--jq", ".commit.sha"], { timeoutMs: GH_TIMEOUT_MS });
  const sha = r.code === 0 ? String(r.stdout ?? "").trim() : "";
  return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

/** Verrou du dépôt (sans attente). */
function lockRepo(ctx, repo, staleMs) {
  return tryAcquire(join(ctx.dir, "locks"), `repo-${repoDirName(repo)}`, { staleMs, info: { kind: "INTEGRATION", repo } });
}

/** Arrête l'éventuel site resté en marche d'après la fiche. */
async function stopOld(ctx, repo, entry) {
  if (!entry?.preview) return;
  const { notes } = await ctx.stop({ preview: entry.preview, exec: ctx.exec, git: ctx.gitParts, cacheDir: cachePath(ctx.workRoot, repo), allowedRoot: ctx.cfg.workRoot });
  ctx.out(`${repo} : site de prévisualisation précédent arrêté${notes.length ? ` (${notes.join(" ; ")})` : ""}`);
}

/** Le lot n'existe plus : arrête le site resté en marche et supprime la fiche. */
async function retire(ctx, repo, entry) {
  if (!entry) return;
  if (ctx.opts.dryRun) {
    ctx.out(`${repo} : lot disparu, la fiche d'intégration serait supprimée (dry-run)`);
    return;
  }
  const lock = lockRepo(ctx, repo, ctx.cfg.timeoutMs + REPO_LOCK_MARGIN_MS);
  if (!lock.acquired) {
    ctx.out(`${repo} : dépôt occupé, repris au prochain cycle`);
    return;
  }
  try {
    await stopOld(ctx, repo, entry);
    removeIntegration(ctx.dir, repo);
    ctx.out(`${repo} : lot disparu, fiche d'intégration supprimée`);
  } finally {
    lock.release();
  }
}

/** Fiche de PR avec la correction mise à jour (créée au besoin), comme saveFix de pr-follow. */
function saveFix(dir, pr, fix) {
  const tracked = loadPr(dir, pr.repo, pr.number);
  const base = tracked ?? recordOpenedPr(dir, { repo: pr.repo, number: pr.number, url: pr.url, branch: pr.branch, runId: pr.runId, issueNumber: pr.issueNumber, now: Date.parse(pr.createdAt) || Date.now() });
  return savePr(dir, { ...base, fix: { ...base.fix, ...fix } });
}

/** Une intégration. Renvoie true si integrate.mjs a été lancé. */
async function integrate(ctx, { repo, lot, signature, decision, entry, label }) {
  const { cfg, out, err, exec, gitParts, ghParts, dir, now } = ctx;
  const lock = lockRepo(ctx, repo, cfg.timeoutMs + REPO_LOCK_MARGIN_MS);
  if (!lock.acquired) {
    out(`${repo} : dépôt occupé, repris au prochain cycle`);
    return false;
  }
  try {
    let cacheDir;
    try {
      cacheDir = await ensureCache({ exec, git: gitParts, gh: ghParts, workRoot: ctx.workRoot, repo });
    } catch (e) {
      err(`${repo} : cache git indisponible (${cleanNote(e?.message ?? e, 200)}), repris au prochain cycle`);
      return false;
    }
    await stopOld(ctx, repo, entry);

    const repoWork = join(cfg.workRoot, repoDirName(repo));
    mkdirSync(repoWork, { recursive: true });
    const resultFile = join(repoWork, `resultat-${new Date(now()).toISOString().replace(/[:.]/g, "-")}.json`);
    const args = ["--repo-dir", cacheDir, "--branches", lot.eligible.map((p) => p.branch).join(","), "--default-branch", lot.base, "--integration-branch", cfg.integrationBranch, "--out", resultFile];
    if (cfg.keepRunning) args.push("--keep-running");
    out(`${repo} : intégration lancée (PR ${label}) - ${decision.reason}`);
    const run = await ctx.run({ script: cfg.script, args, env: childEnv(ctx.env, { MC_INTEGRATION_WORK_ROOT: cfg.workRoot }), timeoutMs: cfg.timeoutMs });
    const outcome = outcomeFromRun({ code: run.code, timedOut: run.timedOut, result: readResult(run.resultFile ?? resultFile), stderrTail: run.stderrTail });

    // Fiche, puis demandes de correction (la fiche ne dépend pas du succès de l'écriture des demandes)
    let plan = { requests: [], exhausted: [], waiting: [], notes: [] };
    if (outcome.verdict === "NEEDS_FIX") plan = planFixRequests({ result: outcome.result, lot: lot.eligible, base: lot.base, maxAttempts: cfg.maxAttempts });
    saveIntegration(dir, buildEntry({ repo, signature, now, integrationBranch: cfg.integrationBranch, base: lot.base, lot: lot.eligible, outcome, failedRetries: decision.failedRetries, resultFile, extraNotes: plan.notes }));
    pruneResults(repoWork);
    out(`${repo} : verdict ${outcome.verdict}`);

    for (const req of plan.requests) {
      const pr = req.pr;
      const createdAt = new Date(now()).toISOString();
      const res = enqueueFixRequest(dir, {
        id: fixRequestId(repo, pr.number, req.attempt),
        repo,
        number: pr.number,
        url: pr.url,
        branch: pr.branch,
        baseBranch: pr.baseBranch,
        headSha: pr.headSha,
        attempt: req.attempt,
        maxAttempts: cfg.maxAttempts,
        createdAt,
        context: "integration",
        failures: req.failures,
      });
      if (res.created) saveFix(dir, pr, { attempts: req.attempt, state: "QUEUED", lastAttemptAt: createdAt, lastError: null, forSha: pr.headSha });
      out(`${repo}#${pr.number} : demande de correction déposée (intégration, tentative ${req.attempt}/${cfg.maxAttempts})`);
    }
    for (const pr of plan.exhausted) {
      if (pr.fix?.state !== "EXHAUSTED") saveFix(dir, pr, { state: "EXHAUSTED" });
      out(`${repo}#${pr.number} : correction épuisée (${pr.fix?.attempts}/${cfg.maxAttempts} tentatives)`);
    }
    for (const pr of plan.waiting) out(`${repo}#${pr.number} : correction déjà en cours`);
    for (const n of plan.notes) out(`${repo} : ${n}`);
    return true;
  } finally {
    lock.release();
  }
}

// N'exécute main() que lancé en ligne de commande (pas à l'import par les tests).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`Erreur inattendue : ${maskSecrets(e?.message ?? e)}`);
      process.exitCode = 1;
    },
  );
}
