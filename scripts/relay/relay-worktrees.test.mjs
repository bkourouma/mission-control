import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readLock, tryAcquire } from "./locks.mjs";
import { exec } from "./proc.mjs";
import {
  addWorktree,
  branchName,
  cachePath,
  cleanupOrphans,
  ensureCache,
  isClaudeBranch,
  pushArgs,
  removeWorktree,
  repoDirName,
  worktreeKey,
  worktreePath,
} from "./worktrees.mjs";

// Faux gh : « gh repo clone <repo> <dossier> -- --bare » => git clone --bare de l'origine locale associée au dépôt.
const FAKE_GH = `
import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const a = process.argv.slice(2);
appendFileSync(process.env.FAKE_GH_LOG, a.join(" ") + "\\n");
if (a[0] === "repo" && a[1] === "clone") {
  const origin = JSON.parse(process.env.FAKE_GH_MAP)[a[2]];
  if (!origin) { console.error("dépôt introuvable : " + a[2]); process.exit(1); }
  execFileSync("git", ["clone", "--bare", "-q", origin, a[3]], { stdio: "inherit" });
  process.exit(0);
}
console.error("commande gh inconnue");
process.exit(1);
`;

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, encoding: "utf8" }).trim();

const gitRaw = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const root = mkdtempSync(join(tmpdir(), "relay-worktrees-"));
const origins = {};
const GIT = ["git"];
let GH;
let ghLog;
let workRoot;
let locksDir;
let n = 0;

function makeOrigin(repo) {
  const bare = join(root, `origin-${repoDirName(repo)}.git`);
  const work = join(root, `seed-${repoDirName(repo)}`);
  mkdirSync(work, { recursive: true });
  git(root, "init", "-q", "--bare", "-b", "main", bare);
  git(work, "init", "-q", "-b", "main");
  writeFileSync(join(work, "README.md"), `# ${repo}\n`);
  git(work, "add", "-A");
  git(work, "commit", "-q", "-m", "init");
  git(work, "push", "-q", bare, "main");
  origins[repo] = bare;
}

beforeAll(() => {
  makeOrigin("o/one");
  makeOrigin("o/two");
  const fake = join(root, "fake-gh.mjs");
  writeFileSync(fake, FAKE_GH);
  GH = ["node", fake];
  ghLog = join(root, "gh.log");
  process.env.FAKE_GH_MAP = JSON.stringify(origins);
  process.env.FAKE_GH_LOG = ghLog;
});

beforeEach(() => {
  workRoot = join(root, `work${++n}`);
  locksDir = join(workRoot, "state", "locks");
  mkdirSync(workRoot, { recursive: true });
  writeFileSync(ghLog, "");
});

afterAll(() => {
  delete process.env.FAKE_GH_MAP;
  delete process.env.FAKE_GH_LOG;
  rmSync(root, { recursive: true, force: true });
});

const ctx = (repo) => ({ exec, git: GIT, gh: GH, workRoot, repo });
const ghCalls = () => readFileSync(ghLog, "utf8").split("\n").filter(Boolean);
const branches = (cache) => git(cache, "branch", "--list", "--format=%(refname:short)").split("\n").filter(Boolean);

describe("noms et branches (logique pure)", () => {
  it("chemins", () => {
    expect(repoDirName("o/one")).toBe("o__one");
    expect(cachePath("/w", "o/one")).toBe(join("/w", "cache", "o__one.git"));
    expect(worktreePath("/w", "o/one", "k1")).toBe(join("/w", "wt", "o__one", "k1"));
  });
  it("worktreeKey", () => {
    expect(worktreeKey("cmus/ab:c_d-1")).toBe("cmusabc_d-1");
    expect(worktreeKey("a".repeat(100))).toHaveLength(40);
    expect(() => worktreeKey("///")).toThrow(Error);
    expect(() => worktreeKey(undefined)).toThrow(Error);
  });
  it("branchName", () => {
    expect(branchName("issue", 7)).toBe("claude/issue-7");
    expect(branchName("superviseur", "ab12cd")).toBe("claude/superviseur-ab12cd");
    expect(branchName("seo-rapport", "site_1")).toBe("claude/seo-rapport-site_1");
    expect(branchName("issue", 7, { takenRemotely: true, runId: "cmus-xxxxE53e" })).toBe("claude/issue-7-E53e");
    expect(branchName("issue", 7, { takenRemotely: true, runId: "ab-12_cd!" })).toBe("claude/issue-7-12cd");
    expect(() => branchName("issue", 7, { takenRemotely: true })).toThrow(Error);
  });
  it("branchName refuse les types et ids invalides", () => {
    expect(() => branchName("main", 7)).toThrow(Error);
    for (const id of ["", "a b", "a/b", "../x", "a..b", "x;rm", "-"+"x\n"]) expect(() => branchName("issue", id)).toThrow(Error);
  });
  it("isClaudeBranch", () => {
    expect(isClaudeBranch("claude/issue-7", "main")).toBe(true);
    expect(isClaudeBranch("claude/a/b", "main")).toBe(true);
    for (const b of ["main", "feature/x", "claude/", "claude/a..b", "claude//a", "claude/a/", "claude/a.lock", "claude/a b", "claude/a;b", "", undefined]) expect(isClaudeBranch(b, "main"), String(b)).toBe(false);
    expect(isClaudeBranch("claude/issue-7", "claude/issue-7")).toBe(false);
  });
});

describe("pushArgs : jamais de push sur la branche par défaut", () => {
  it("branche claude/ valide", () => {
    expect(pushArgs("claude/issue-7", "main")).toEqual(["push", "origin", "HEAD:refs/heads/claude/issue-7"]);
  });
  it("refuse la branche par défaut et tout ce qui n'est pas claude/", () => {
    expect(() => pushArgs("main", "main")).toThrow(Error);
    expect(() => pushArgs("main", "develop")).toThrow(Error);
    expect(() => pushArgs("master", "main")).toThrow(Error);
    expect(() => pushArgs("claude/x", "claude/x")).toThrow(Error);
    expect(() => pushArgs("", "main")).toThrow(Error);
  });
  it("aucune option de force, quelle que soit la branche", () => {
    for (const b of ["claude/issue-7", "claude/superviseur-ab12cd", "claude/seo-rapport-1"]) {
      const a = pushArgs(b, "main");
      expect(a.some((x) => /force|^-f$|^\+/.test(x))).toBe(false);
      expect(a.join(" ")).not.toMatch(/--force|--no-verify|:\+|\+refs/);
    }
  });
});

describe("ensureCache", () => {
  it("clone bare au premier appel, puis fetch seulement", async () => {
    const dir = await ensureCache(ctx("o/one"));
    expect(dir).toBe(cachePath(workRoot, "o/one"));
    expect(git(dir, "rev-parse", "--is-bare-repository")).toBe("true");
    expect(gitRaw(dir, "config", "user.name")).toBe("Claude (Mission Control)");
    expect(gitRaw(dir, "config", "user.email")).toBe("noreply@anthropic.com");
    expect(git(dir, "rev-parse", "--verify", "refs/remotes/origin/main")).toMatch(/^[0-9a-f]{40}$/);
    expect(ghCalls()).toHaveLength(1);
    await ensureCache(ctx("o/one"));
    expect(ghCalls()).toHaveLength(1);
  });
  it("le second appel récupère les nouveaux commits d'origin", async () => {
    const dir = await ensureCache(ctx("o/one"));
    const before = git(dir, "rev-parse", "refs/remotes/origin/main");
    const work = join(root, "seed-o__one");
    writeFileSync(join(work, "b.txt"), "b\n");
    git(work, "add", "-A");
    git(work, "commit", "-q", "-m", "b");
    git(work, "push", "-q", origins["o/one"], "main");
    await ensureCache(ctx("o/one"));
    expect(git(dir, "rev-parse", "refs/remotes/origin/main")).not.toBe(before);
  });
  it("erreur claire en français si gh échoue ; dépôt invalide refusé", async () => {
    await expect(ensureCache(ctx("o/inconnu"))).rejects.toThrow(/Clonage de o\/inconnu impossible/);
    await expect(ensureCache(ctx("pas un depot"))).rejects.toThrow(/Dépôt invalide/);
  });
});

describe("addWorktree / removeWorktree", () => {
  const add = async (repo, key, branch) => {
    await ensureCache(ctx(repo));
    return addWorktree({ ...ctx(repo), key, branch, startPoint: "refs/remotes/origin/main" });
  };

  it("crée la branche claude/issue-7 depuis origin/main", async () => {
    const path = await add("o/one", "k1", "claude/issue-7");
    expect(path).toBe(worktreePath(workRoot, "o/one", "k1"));
    expect(existsSync(join(path, "README.md"))).toBe(true);
    expect(git(path, "rev-parse", "--abbrev-ref", "HEAD")).toBe("claude/issue-7");
    expect(git(path, "rev-parse", "HEAD")).toBe(git(cachePath(workRoot, "o/one"), "rev-parse", "refs/remotes/origin/main"));
  });
  it("refuse un dossier existant", async () => {
    await add("o/one", "k1", "claude/issue-7");
    await expect(addWorktree({ ...ctx("o/one"), key: "k1", branch: "claude/issue-8", startPoint: "refs/remotes/origin/main" })).rejects.toThrow(/existe déjà/);
  });
  it("refuse une branche déjà extraite dans un autre worktree", async () => {
    await add("o/one", "k1", "claude/issue-7");
    await expect(addWorktree({ ...ctx("o/one"), key: "k2", branch: "claude/issue-7", startPoint: "refs/remotes/origin/main" })).rejects.toThrow(/Création du worktree impossible/);
    expect(existsSync(worktreePath(workRoot, "o/one", "k2"))).toBe(false);
  });
  it("deux worktrees de deux dépôts différents coexistent", async () => {
    const p1 = await add("o/one", "k1", "claude/issue-7");
    const p2 = await add("o/two", "k1", "claude/issue-7");
    expect(p1).not.toBe(p2);
    expect(readFileSync(join(p1, "README.md"), "utf8")).toContain("o/one");
    expect(readFileSync(join(p2, "README.md"), "utf8")).toContain("o/two");
    writeFileSync(join(p1, "x.txt"), "x");
    expect(existsSync(join(p2, "x.txt"))).toBe(false);
  });
  it("removeWorktree : dossier, branche et métadonnées disparus ; ne lève jamais", async () => {
    const path = await add("o/one", "k1", "claude/issue-7");
    const cache = cachePath(workRoot, "o/one");
    expect(branches(cache)).toContain("claude/issue-7");
    await removeWorktree({ ...ctx("o/one"), key: "k1", branch: "claude/issue-7" });
    expect(existsSync(path)).toBe(false);
    expect(branches(cache)).not.toContain("claude/issue-7");
    expect(git(cache, "worktree", "list", "--porcelain")).not.toContain("wt/o__one/k1");
    expect(existsSync(join(cache, "worktrees", "k1"))).toBe(false);
    // déjà supprimé, cache absent, branche inexistante : aucune exception
    await expect(removeWorktree({ ...ctx("o/one"), key: "k1", branch: "claude/issue-7" })).resolves.toBeUndefined();
    await expect(removeWorktree({ ...ctx("o/jamais"), key: "zz", branch: "claude/x" })).resolves.toBeUndefined();
    // on peut recréer le même worktree ensuite
    await add("o/one", "k1", "claude/issue-7");
  });
  it("removeWorktree supprime un dossier resté sur disque", async () => {
    const path = await add("o/one", "k1", "claude/issue-7");
    writeFileSync(join(path, "non-suivi.txt"), "x");
    await removeWorktree({ ...ctx("o/one"), key: "k1", branch: "claude/issue-7" });
    expect(existsSync(path)).toBe(false);
  });
});

describe("cleanupOrphans", () => {
  it("supprime un worktree sans verrou, conserve celui dont le verrou est vivant", async () => {
    await ensureCache(ctx("o/one"));
    const start = "refs/remotes/origin/main";
    const orphan = await addWorktree({ ...ctx("o/one"), key: "orphelin", branch: "claude/issue-1", startPoint: start });
    const vivant = await addWorktree({ ...ctx("o/one"), key: "vivant", branch: "claude/issue-2", startPoint: start });
    const lock = tryAcquire(locksDir, "wt-o__one-vivant");
    expect(lock.acquired).toBe(true);

    const removed = await cleanupOrphans({ exec, git: GIT, workRoot, locksDir });
    expect(removed).toEqual([{ repo: "o/one", key: "orphelin", path: orphan }]);
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(vivant)).toBe(true);
    const bs = branches(cachePath(workRoot, "o/one"));
    expect(bs).not.toContain("claude/issue-1");
    expect(bs).toContain("claude/issue-2");

    lock.release();
    const again = await cleanupOrphans({ exec, git: GIT, workRoot, locksDir });
    expect(again.map((r) => r.key)).toEqual(["vivant"]);
    // plus de worktree : le dossier du dépôt est retiré, un nouvel appel ne fait rien
    expect(existsSync(join(workRoot, "wt", "o__one"))).toBe(false);
    expect(await cleanupOrphans({ exec, git: GIT, workRoot, locksDir })).toEqual([]);
  });
  it("un verrou dont le pid est mort ne protège pas ; isLive injecté prime", async () => {
    await ensureCache(ctx("o/one"));
    await addWorktree({ ...ctx("o/one"), key: "mort", branch: "claude/issue-3", startPoint: "refs/remotes/origin/main" });
    writeFileSync(join(workRoot, "wt", "o__one", "mort", "x"), "x");
    mkdirSync(locksDir, { recursive: true });
    writeFileSync(join(locksDir, "wt-o__one-mort.lock"), JSON.stringify({ pid: 2 ** 31 - 2, startedAt: 1, token: "t" }));
    expect(await cleanupOrphans({ exec, git: GIT, workRoot, locksDir, isLive: () => true })).toEqual([]);
    const removed = await cleanupOrphans({ exec, git: GIT, workRoot, locksDir });
    expect(removed.map((r) => r.key)).toEqual(["mort"]);
  });
  it("saute un dépôt dont le verrou de cache est tenu, libère le sien, ne bloque pas les autres", async () => {
    await ensureCache(ctx("o/one"));
    await ensureCache(ctx("o/two"));
    const start = "refs/remotes/origin/main";
    const one = await addWorktree({ ...ctx("o/one"), key: "orph1", branch: "claude/issue-11", startPoint: start });
    const two = await addWorktree({ ...ctx("o/two"), key: "orph2", branch: "claude/issue-12", startPoint: start });
    const cacheLock = tryAcquire(locksDir, "cache-o__one");
    expect(cacheLock.acquired).toBe(true);

    const removed = await cleanupOrphans({ exec, git: GIT, workRoot, locksDir });
    expect(removed.map((r) => r.key)).toEqual(["orph2"]);
    expect(existsSync(one)).toBe(true);
    expect(existsSync(two)).toBe(false);
    expect(readLock(locksDir, "cache-o__one").token).toBe(cacheLock.token); // le verrou d'autrui est intact
    expect(readLock(locksDir, "cache-o__two")).toBeNull(); // le nôtre est relâché

    cacheLock.release();
    const again = await cleanupOrphans({ exec, git: GIT, workRoot, locksDir });
    expect(again.map((r) => r.key)).toEqual(["orph1"]);
    expect(existsSync(one)).toBe(false);
    expect(readLock(locksDir, "cache-o__one")).toBeNull();
  });
  it("ne lève jamais, même sans dossier wt ni cache", async () => {
    expect(await cleanupOrphans({ exec, git: GIT, workRoot, locksDir })).toEqual([]);
    mkdirSync(join(workRoot, "wt", "x__y", "k"), { recursive: true });
    const r = await cleanupOrphans({ exec, git: GIT, workRoot, locksDir });
    expect(r.map((x) => x.key)).toEqual(["k"]);
    expect(existsSync(join(workRoot, "wt", "x__y", "k"))).toBe(false);
  });
});
