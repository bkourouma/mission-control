/**
 * Opérations git de l'outil d'intégration. Tout se passe dans des worktrees détachés : le dossier de travail du clone
 * (`repoDir`) n'est jamais modifié, et aucune branche locale n'est créée. Les écritures distantes passent uniquement par
 * `pushIntegration`, qui impose le garde-fou « jamais la branche par défaut, toujours sous claude/ ».
 */
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { devNull } from "node:os";
import { buildPushArgs, isProtectedBranch, isValidRefName, splitCommand } from "./core.mjs";

const GIT_TIMEOUT_MS = 5 * 60_000;

/** Environnement de git : jamais d'invite, messages stables, identité des commits de fusion. */
function gitEnv(base = process.env) {
  return {
    ...base,
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
    GIT_AUTHOR_NAME: "Mission Control",
    GIT_AUTHOR_EMAIL: "mission-control@localhost",
    GIT_COMMITTER_NAME: "Mission Control",
    GIT_COMMITTER_EMAIL: "mission-control@localhost",
  };
}

/**
 * Fabrique un exécuteur git. `gitCmd` peut être « git » ou une commande composée (GIT_CMD). Les hooks du dépôt sont
 * désactivés (`core.hooksPath`) : les branches fusionnées ne doivent pouvoir exécuter aucun code via git.
 */
export function createGit({ gitCmd = process.env.GIT_CMD || "git", env = process.env, log = () => {} } = {}) {
  const base = splitCommand(gitCmd);
  if (!base.length) throw new Error("GIT_CMD vide.");
  const [bin, ...pre] = base;
  const fullEnv = gitEnv(env);
  /** `git(args, { cwd, allowFail })` → { ok, code, stdout, stderr } ; ne lève que pour une erreur de lancement. */
  return function git(args, { cwd, allowFail = true, timeoutMs = GIT_TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
      const fullArgs = [...pre, "-c", `core.hooksPath=${devNull}`, "-c", "core.autocrlf=false", "-c", "advice.detachedHead=false", ...args];
      log(`git ${args.join(" ")}`);
      let child;
      try {
        child = spawn(bin, fullArgs, { cwd, env: fullEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        reject(e);
        return;
      }
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const res = { ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() };
        if (!res.ok && !allowFail) reject(new Error(`git ${args[0]} a échoué (code ${code}) : ${res.stderr || res.stdout}`.slice(0, 600)));
        else resolve(res);
      });
    });
  };
}

/** Branche par défaut : option, sinon `refs/remotes/<remote>/HEAD`, sinon main puis master. */
export async function detectDefaultBranch(git, repoDir, remote, override) {
  if (override) return override;
  const head = await git(["symbolic-ref", "--short", `refs/remotes/${remote}/HEAD`], { cwd: repoDir });
  if (head.ok && head.stdout.startsWith(`${remote}/`)) return head.stdout.slice(remote.length + 1);
  for (const name of ["main", "master"]) {
    const r = await git(["ls-remote", "--exit-code", "--heads", remote, `refs/heads/${name}`], { cwd: repoDir });
    if (r.ok) return name;
  }
  throw new Error("Branche par défaut introuvable : indiquer --default-branch.");
}

/** Met à jour `refs/remotes/<remote>/<branche>` ; renvoie l'empreinte ou null si la branche n'existe pas à distance. */
export async function fetchBranch(git, repoDir, remote, branch) {
  if (!isValidRefName(branch)) return null;
  const r = await git(["fetch", "--no-tags", "--quiet", remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`], { cwd: repoDir });
  if (!r.ok) return null;
  const sha = await git(["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${branch}^{commit}`], { cwd: repoDir });
  return sha.ok ? sha.stdout : null;
}

/** Empreinte de la branche à distance sans rien télécharger (null si absente). */
export async function remoteSha(git, repoDir, remote, branch) {
  const r = await git(["ls-remote", "--heads", remote, `refs/heads/${branch}`], { cwd: repoDir });
  if (!r.ok) return null;
  const line = r.stdout.split(/\r?\n/).find((l) => l.endsWith(`refs/heads/${branch}`));
  return line ? line.split(/\s+/)[0] : null;
}

/** Crée un worktree détaché sur `startPoint` (aucune branche locale créée). */
export async function addWorktree(git, repoDir, dir, startPoint) {
  await git(["worktree", "prune"], { cwd: repoDir });
  await git(["worktree", "add", "--detach", dir, startPoint], { cwd: repoDir, allowFail: false });
}

/** Supprime un worktree (et son dossier) sans jamais échouer. */
export async function removeWorktree(git, repoDir, dir) {
  try {
    await git(["worktree", "remove", "--force", dir], { cwd: repoDir });
  } catch {
    /* on retombe sur la suppression du dossier */
  }
  try {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* fichier verrouillé (Windows) : sans gravité, le dossier est temporaire */
  }
  try {
    await git(["worktree", "prune"], { cwd: repoDir });
  } catch {
    /* sans gravité */
  }
}

export async function headSha(git, dir) {
  const r = await git(["rev-parse", "HEAD"], { cwd: dir, allowFail: false });
  return r.stdout;
}

/**
 * Fusionne `<remote>/<branch>` dans le worktree d'intégration (HEAD détaché, jamais la branche par défaut).
 * Conflit → fusion annulée, état de départ rétabli. Renvoie { status, detail, files?, sha? }.
 */
export async function mergeBranch(git, dir, remote, branch) {
  const before = await headSha(git, dir);
  const m = await git(["merge", "--no-ff", "--no-edit", "-m", `Intégration de ${branch}`, `refs/remotes/${remote}/${branch}`], { cwd: dir });
  if (m.ok) {
    const after = await headSha(git, dir);
    if (after === before) return { status: "deja_a_jour", detail: "déjà contenue dans la branche d'intégration", sha: after };
    return { status: "integree", detail: "fusionnée", sha: after };
  }
  const conflicted = await git(["diff", "--name-only", "--diff-filter=U"], { cwd: dir });
  const files = conflicted.stdout.split(/\r?\n/).filter(Boolean);
  await git(["merge", "--abort"], { cwd: dir });
  // Sécurité : si l'abandon n'a pas rétabli l'état de départ, on y revient explicitement.
  if ((await headSha(git, dir)) !== before || (await git(["status", "--porcelain"], { cwd: dir })).stdout) {
    await git(["reset", "--hard", before], { cwd: dir });
    await git(["clean", "-fd"], { cwd: dir });
  }
  if (files.length) return { status: "conflit", detail: `${files.length} fichier(s) en conflit : ${files.slice(0, 5).join(", ")}${files.length > 5 ? "…" : ""}`, files };
  return { status: "erreur", detail: (m.stderr || m.stdout || "fusion impossible").slice(0, 300) };
}

/** Fichiers modifiés entre deux références. */
export async function changedFiles(git, dir, from, to = "HEAD") {
  const r = await git(["diff", "--name-only", from, to], { cwd: dir });
  return r.ok ? r.stdout.split(/\r?\n/).filter(Boolean) : [];
}

/**
 * Pousse HEAD du worktree vers `refs/heads/<integrationBranch>` UNIQUEMENT. La branche d'intégration est reconstruite à chaque
 * passage depuis la branche par défaut : son historique diverge de la précédente, d'où `--force-with-lease` limité à cette
 * branche et à l'empreinte observée juste avant (si quelqu'un l'a modifiée entre-temps, le push est refusé).
 */
export async function pushIntegration(git, dir, { remote, integrationBranch, defaultBranch, leaseSha }) {
  if (isProtectedBranch(integrationBranch, defaultBranch)) throw new Error("Poussée refusée : branche par défaut ou protégée.");
  const args = buildPushArgs({ remote, branch: integrationBranch, defaultBranch, leaseSha });
  const r = await git(args, { cwd: dir });
  return { ok: r.ok, detail: r.ok ? "" : (r.stderr || r.stdout).slice(0, 400) };
}
