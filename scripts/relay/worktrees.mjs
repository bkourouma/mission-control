/**
 * Cache git par dépôt (clone --bare) et worktrees par run : chaque run travaille dans son propre dossier,
 * créé depuis `origin/<branche par défaut>` du cache. Plus jamais de `reset --hard` d'un clone partagé.
 *
 * Toutes les fonctions qui lancent git reçoivent `exec` (signature de proc.mjs : exec(parts, args, { cwd }) => { code, stdout, stderr })
 * et `git` / `gh` sous forme de tableaux de commande (ex. ["git"]), pour être testables avec un vrai git local et un faux gh.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { isPidAlive, readLock, tryAcquire } from "./locks.mjs";
import { REPO_RE, shortError } from "./proc.mjs";

/** Dossier d'un dépôt dans WORK_ROOT : « owner/name » -> « owner__name ». */
export const repoDirName = (repo) => repo.replace("/", "__");
/** Cache git (clone bare) : <workRoot>/cache/<owner>__<repo>.git */
export const cachePath = (workRoot, repo) =>
  join(workRoot, "cache", `${repoDirName(repo)}.git`);
const worktreesRoot = (workRoot) => join(workRoot, "wt");
const worktreeRepoDir = (workRoot, repo) =>
  join(worktreesRoot(workRoot), repoDirName(repo));

/** Clé de dossier d'un worktree, dérivée de l'identifiant du run : [A-Za-z0-9_-], 40 caractères au plus, jamais vide. */
export function worktreeKey(runId) {
  const key = String(runId ?? "")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 40);
  if (!key)
    throw new Error("Identifiant de run inutilisable pour nommer un worktree.");
  return key;
}

export const worktreePath = (workRoot, repo, key) =>
  join(worktreeRepoDir(workRoot, repo), key);

const BRANCH_TYPES = ["issue", "superviseur", "seo-rapport"];

/**
 * Nom de branche du run : claude/<type>-<id> ; si elle existe déjà sur GitHub (`takenRemotely`),
 * on ajoute les 4 derniers caractères alphanumériques de l'identifiant du run.
 */
export function branchName(type, id, { takenRemotely = false, runId } = {}) {
  if (!BRANCH_TYPES.includes(type))
    throw new Error(`Type de branche inconnu : ${String(type)}`);
  const sid = String(id ?? "");
  if (
    !/^[A-Za-z0-9._-]+$/.test(sid) ||
    sid.includes("..") ||
    sid.endsWith(".lock") ||
    sid.endsWith(".")
  )
    throw new Error(`Identifiant de branche invalide : ${sid}`);
  const base = `claude/${type}-${sid}`;
  if (!takenRemotely) return base;
  const tail = String(runId ?? "")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(-4);
  if (!tail)
    throw new Error(
      "Branche déjà prise : identifiant de run requis pour la suffixer.",
    );
  return `${base}-${tail}`;
}

/** Branche poussable par le relais : préfixe claude/, caractères sûrs, différente de la branche de base. */
export function isClaudeBranch(branch, base) {
  const b = String(branch ?? "");
  return (
    b.startsWith("claude/") &&
    b.length > "claude/".length &&
    /^[A-Za-z0-9._/-]+$/.test(b) &&
    !b.includes("..") &&
    !b.includes("//") &&
    !b.endsWith("/") &&
    !b.endsWith(".lock") &&
    b !== base
  );
}

/** Arguments de `git push` : jamais --force, jamais la branche par défaut, uniquement une branche claude/... */
export function pushArgs(branch, base) {
  if (!isClaudeBranch(branch, base))
    throw new Error(
      `Poussée refusée : « ${String(branch)} » n'est pas une branche claude/ distincte de la branche par défaut.`,
    );
  return ["push", "origin", `HEAD:refs/heads/${branch}`];
}

const GIT_NAME = "Claude (Mission Control)";
const GIT_EMAIL = "noreply@anthropic.com";

/** Crée le cache (clone bare) s'il est absent, configure identité et refspec, puis `fetch --prune`. Retourne le chemin du cache. */
export async function ensureCache({ exec, git, gh, workRoot, repo }) {
  if (!REPO_RE.test(repo)) throw new Error(`Dépôt invalide : ${repo}`);
  const dir = cachePath(workRoot, repo);
  if (!existsSync(join(dir, "HEAD"))) {
    mkdirSync(join(workRoot, "cache"), { recursive: true });
    rmSync(dir, { recursive: true, force: true }); // reste d'un clone interrompu
    const r = await exec(gh, ["repo", "clone", repo, dir, "--", "--bare"], {
      cwd: workRoot,
    });
    if (r.code !== 0)
      throw new Error(
        `Clonage de ${repo} impossible : ${shortError(r.stderr || r.stdout)}`,
      );
  }
  const steps = [
    ["config", "user.name", GIT_NAME],
    ["config", "user.email", GIT_EMAIL],
    ["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"],
    ["fetch", "--prune", "origin"],
  ];
  for (const s of steps) {
    const r = await exec(git, ["-C", dir, ...s], { cwd: workRoot });
    if (r.code !== 0)
      throw new Error(
        `git ${s[0]} impossible pour ${repo} : ${shortError(r.stderr || r.stdout)}`,
      );
  }
  return dir;
}

/** Crée le worktree (branche `branch` depuis `startPoint`). Refuse un dossier existant. Retourne le chemin. */
export async function addWorktree({
  exec,
  git,
  workRoot,
  repo,
  key,
  branch,
  startPoint,
}) {
  const path = worktreePath(workRoot, repo, key);
  if (existsSync(path))
    throw new Error(`Le dossier de travail existe déjà : ${path}`);
  mkdirSync(worktreeRepoDir(workRoot, repo), { recursive: true });
  const r = await exec(
    git,
    [
      "-C",
      cachePath(workRoot, repo),
      "worktree",
      "add",
      "-B",
      branch,
      path,
      startPoint,
    ],
    { cwd: workRoot },
  );
  if (r.code !== 0)
    throw new Error(
      `Création du worktree impossible (${branch}) : ${shortError(r.stderr || r.stdout)}`,
    );
  return path;
}

/** Supprime le worktree, ses métadonnées et la branche locale. Ne lève jamais (erreurs ignorées). */
export async function removeWorktree({
  exec,
  git,
  workRoot,
  repo,
  key,
  branch,
}) {
  try {
    const path = worktreePath(workRoot, repo, key);
    const cache = cachePath(workRoot, repo);
    await exec(git, ["-C", cache, "worktree", "remove", "--force", path], {
      cwd: workRoot,
    });
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {
      /* verrouillé par un processus : le prochain nettoyage réessaiera */
    }
    await exec(git, ["-C", cache, "worktree", "prune"], { cwd: workRoot });
    if (branch)
      await exec(git, ["-C", cache, "branch", "-D", branch], { cwd: workRoot });
  } catch {
    /* ne jamais lever */
  }
}

const CACHE_LOCK_STALE_MS = 15 * 60_000;

const subDirs = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
};

/**
 * Supprime les worktrees sans verrou vivant (runs interrompus), prune les caches, retire les dossiers vides.
 * `isLive(lockName)` : le verrou `wt-<owner>__<repo>-<clé>` est-il tenu ? (par défaut : lu dans `locksDir`, pid vivant.)
 * Avec `locksDir`, un dépôt dont le verrou de cache `cache-<owner>__<repo>` est tenu est sauté (ni suppression ni prune) ;
 * ce verrou est pris sans attendre (périmé après 15 min) puis relâché.
 * @returns {Promise<{repo:string,key:string,path:string}[]>} les worktrees supprimés
 */
export async function cleanupOrphans({
  exec,
  git,
  workRoot,
  locksDir,
  isLive,
}) {
  const removed = [];
  const live =
    isLive ??
    ((lockName) => {
      const holder = locksDir ? readLock(locksDir, lockName) : null;
      return !!holder && isPidAlive(holder.pid);
    });
  try {
    const root = worktreesRoot(workRoot);
    for (const repoDir of subDirs(root)) {
      const repo = repoDir.replace("__", "/");
      const cache = join(workRoot, "cache", `${repoDir}.git`);
      let cacheLock = null;
      if (locksDir) {
        cacheLock = tryAcquire(locksDir, `cache-${repoDir}`, {
          staleMs: CACHE_LOCK_STALE_MS,
          info: { purpose: "cleanup-orphans" },
        });
        if (!cacheLock.acquired) continue; // cache en cours d'utilisation : on repassera
      }
      try {
        for (const key of subDirs(join(root, repoDir))) {
          try {
            if (live(`wt-${repoDir}-${key}`)) continue;
            const path = join(root, repoDir, key);
            let branch;
            const b = await exec(
              git,
              ["-C", path, "rev-parse", "--abbrev-ref", "HEAD"],
              { cwd: workRoot },
            );
            const name = b.stdout.trim();
            if (b.code === 0 && name.startsWith("claude/")) branch = name;
            await removeWorktree({ exec, git, workRoot, repo, key, branch });
            removed.push({ repo, key, path });
          } catch {
            /* on passe au suivant */
          }
        }
        try {
          if (existsSync(cache))
            await exec(git, ["-C", cache, "worktree", "prune"], {
              cwd: workRoot,
            });
          if (readdirSync(join(root, repoDir)).length === 0)
            rmdirSync(join(root, repoDir));
        } catch {
          /* dossier non vide ou déjà supprimé */
        }
      } finally {
        cacheLock?.release();
      }
    }
  } catch {
    /* ne jamais lever */
  }
  return removed;
}
