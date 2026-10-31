// Tests purs du vérificateur de pull request : vrai dépôt git temporaire, aucun réseau.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec } from "./proc.mjs";
import { MAX_DIFF_CHARS, assertExactHead, buildDiff, cleanupReviewRefs, exportTree, fetchPullHead, isSafeHeadSha, reviewDirName, reviewRunKey, sanitizeTree, sweepOrphanReviewRefs } from "./verifier.mjs";

const GIT = ["git"];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ID = ["-c", "user.name=Seed", "-c", "user.email=seed@example.com"];

let root;
let cache; // clone --bare de l'origine
let workRoot;
let mainSha;
let prSha;

function canSymlink() {
  const dir = mkdtempSync(join(tmpdir(), "relay-sym-"));
  try {
    writeFileSync(join(dir, "a"), "x");
    symlinkSync(join(dir, "a"), join(dir, "l"));
    return lstatSync(join(dir, "l")).isSymbolicLink();
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const SYMLINKS = canSymlink();
const nl = (text) => text.split(String.fromCharCode(13, 10)).join(String.fromCharCode(10)); // git sous Windows peut convertir les fins de ligne a l'export

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "relay-verifier-"));
  workRoot = join(root, "work");
  mkdirSync(workRoot);
  const origin = join(root, "origin.git");
  const seed = join(root, "seed");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, seed);
  mkdirSync(join(seed, "docs"));
  writeFileSync(join(seed, "docs", "regles.md"), "règle d'origine\n");
  writeFileSync(join(seed, "index.html"), "<h1>Accueil</h1>\n");
  writeFileSync(join(seed, "ancien.txt"), "contenu assez long pour que le renommage soit détecté\nligne 2\nligne 3\n");
  git(seed, "add", "-A");
  git(seed, ...ID, "commit", "-q", "-m", "Initial");
  git(seed, "push", "-q", "origin", "HEAD:refs/heads/main");
  mainSha = git(seed, "rev-parse", "HEAD");

  // La PR : règle modifiée, fichier ajouté, fichier renommé, plus un dossier .claude, un .mcp.json et (si possible) un lien symbolique.
  git(seed, "checkout", "-q", "-b", "pr");
  writeFileSync(join(seed, "docs", "regles.md"), "règle MODIFIÉE par la PR\n");
  writeFileSync(join(seed, "nouveau.txt"), "nouveau\n");
  git(seed, "mv", "ancien.txt", "renomme.txt");
  mkdirSync(join(seed, ".claude"));
  writeFileSync(join(seed, ".claude", "settings.json"), "{}\n");
  writeFileSync(join(seed, ".mcp.json"), "{}\n");
  writeFileSync(join(seed, ".claude.json"), "{}\n");
  if (SYMLINKS) symlinkSync("/etc/hostname", join(seed, "lien-externe"));
  git(seed, "add", "-A");
  git(seed, ...ID, "commit", "-q", "-m", "La PR");
  prSha = git(seed, "rev-parse", "HEAD");
  git(seed, "push", "-q", "origin", "HEAD:refs/heads/pr");
  git(origin, "update-ref", "refs/pull/8/head", prSha);

  cache = join(workRoot, "cache.git");
  git(root, "clone", "-q", "--bare", origin, cache);
  git(cache, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
  git(cache, "fetch", "-q", "origin");
}, 120_000); // une vingtaine de commandes git : lent sous Windows quand la suite tourne en parallèle
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("noms et validations", () => {
  it("isSafeHeadSha : 40 ou 64 hexadécimaux minuscules", () => {
    expect(isSafeHeadSha("a".repeat(40))).toBe(true);
    expect(isSafeHeadSha("0123456789abcdef".repeat(4))).toBe(true);
    for (const bad of ["", "a".repeat(39), "a".repeat(41), "A".repeat(40), "g".repeat(40), `${"a".repeat(39)} `, "HEAD", "main", null, undefined, 12, `${"a".repeat(40)}\n`]) expect(isSafeHeadSha(bad), String(bad)).toBe(false);
  });
  it("reviewDirName : rev-<id assaini> ; id inutilisable => Error", () => {
    expect(reviewDirName("cmus-ABC_123")).toBe("rev-cmus-ABC_123");
    expect(reviewDirName("a/../b c")).toBe("rev-abc");
    expect(reviewRunKey("a/../b c")).toBe("abc");
    expect(() => reviewDirName("/../")).toThrow(Error);
    expect(() => reviewDirName("")).toThrow(Error);
  });
  it("assertExactHead : égal passe ; différent ou vide lève avec le bon message", () => {
    expect(() => assertExactHead(prSha, prSha)).not.toThrow();
    expect(() => assertExactHead(prSha, "b".repeat(40))).toThrow("le commit demandé n'est plus la tête de la pull request");
    expect(() => assertExactHead("", prSha)).toThrow("commit introuvable");
  });
});

describe("fetchPullHead / exportTree / buildDiff / cleanupReviewRefs", () => {
  it("récupère la tête de la PR dans refs/review/<clé>, puis supprime la référence", async () => {
    const sha = await fetchPullHead({ exec, git: GIT, cacheDir: cache, workRoot, prNumber: 8, runKey: "k1" });
    expect(sha).toBe(prSha);
    expect(git(cache, "rev-parse", "refs/review/k1")).toBe(prSha);
    await cleanupReviewRefs({ exec, git: GIT, cacheDir: cache, workRoot, runKey: "k1" });
    expect(git(cache, "for-each-ref", "refs/review")).toBe("");
    await expect(cleanupReviewRefs({ exec, git: GIT, cacheDir: cache, workRoot, runKey: "absente" })).resolves.toBeUndefined();
  });

  it("PR inexistante : fetchPullHead lève", async () => {
    await expect(fetchPullHead({ exec, git: GIT, cacheDir: cache, workRoot, prNumber: 999, runKey: "k2" })).rejects.toThrow(/pull request n°999/);
    await expect(fetchPullHead({ exec, git: GIT, cacheDir: cache, workRoot, prNumber: 0, runKey: "k2" })).rejects.toThrow(Error);
  });

  it("exportTree : les fichiers du commit, sans .git, sans toucher au cache ; le fichier d'index temporaire n'est pas dans dest", async () => {
    const dest = join(root, "export-pr");
    await exportTree({ exec, git: GIT, cacheDir: cache, rev: prSha, dest, workRoot });
    expect(nl(readFileSync(join(dest, "docs", "regles.md"), "utf8"))).toBe("règle MODIFIÉE par la PR\n");
    expect(existsSync(join(dest, "nouveau.txt"))).toBe(true);
    expect(existsSync(join(dest, "renomme.txt"))).toBe(true);
    expect(existsSync(join(dest, "ancien.txt"))).toBe(false);
    expect(existsSync(join(dest, ".git"))).toBe(false);
    expect(readdirSync(dest).some((n) => n.startsWith("mc-review-index"))).toBe(false);

    const base = join(root, "export-base");
    await exportTree({ exec, git: GIT, cacheDir: cache, rev: "refs/remotes/origin/main", dest: base, workRoot });
    expect(nl(readFileSync(join(base, "docs", "regles.md"), "utf8"))).toBe("règle d'origine\n");
    expect(existsSync(join(base, "nouveau.txt"))).toBe(false);
    expect(git(cache, "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("exportTree : révision inconnue => Error", async () => {
    await expect(exportTree({ exec, git: GIT, cacheDir: cache, rev: "c".repeat(40), dest: join(root, "export-ko"), workRoot })).rejects.toThrow(Error);
  });

  it("buildDiff : diff contre la branche par défaut (renommage détecté) et liste name-status", async () => {
    const { diff, files } = await buildDiff({ exec, git: GIT, cacheDir: cache, workRoot, baseRef: "refs/remotes/origin/main", headSha: prSha });
    expect(diff).toContain("-règle d'origine");
    expect(diff).toContain("+règle MODIFIÉE par la PR");
    expect(diff).toContain("rename from ancien.txt");
    expect(diff).not.toContain("\u001b[");
    expect(diff).not.toContain("[diff tronqué]");
    const lines = files.trim().split("\n");
    expect(lines).toContain("M\tdocs/regles.md");
    expect(lines).toContain("A\tnouveau.txt");
    expect(lines.some((l) => /^R\d+\tancien\.txt\trenomme\.txt$/.test(l))).toBe(true);
    expect(mainSha).not.toBe(prSha);
  });

  it("buildDiff : tronqué à 300 000 caractères avec la ligne finale", async () => {
    const seed = join(root, "seed");
    git(seed, "checkout", "-q", "-b", "gros", mainSha);
    writeFileSync(join(seed, "gros.txt"), `${"x".repeat(99)}\n`.repeat(4000));
    git(seed, "add", "-A");
    git(seed, ...ID, "commit", "-q", "-m", "Gros");
    const bigSha = git(seed, "rev-parse", "HEAD");
    git(seed, "push", "-q", "origin", "HEAD:refs/heads/gros");
    git(cache, "fetch", "-q", "origin");
    const { diff } = await buildDiff({ exec, git: GIT, cacheDir: cache, workRoot, baseRef: "refs/remotes/origin/main", headSha: bigSha });
    expect(diff.length).toBeLessThan(MAX_DIFF_CHARS + 40);
    expect(diff.trimEnd().endsWith("[diff tronqué]")).toBe(true);
  });

  it("buildDiff : référence inconnue => Error", async () => {
    await expect(buildDiff({ exec, git: GIT, cacheDir: cache, workRoot, baseRef: "refs/remotes/origin/absente", headSha: prSha })).rejects.toThrow(Error);
  });
});

describe("sanitizeTree", () => {
  it("retire .claude, .claude.json, .mcp.json (à toute profondeur) et compte les éléments", () => {
    const dir = mkdtempSync(join(root, "san-"));
    mkdirSync(join(dir, ".claude", "agents"), { recursive: true });
    writeFileSync(join(dir, ".claude", "agents", "x.md"), "x");
    mkdirSync(join(dir, "sous", "dossier"), { recursive: true });
    writeFileSync(join(dir, "sous", "dossier", ".mcp.json"), "{}");
    writeFileSync(join(dir, "sous", ".claude.json"), "{}");
    writeFileSync(join(dir, "garde.md"), "ok");
    writeFileSync(join(dir, "CLAUDE.md"), "règles");
    expect(sanitizeTree(dir, { role: "base" })).toBe(3);
    expect(existsSync(join(dir, ".claude"))).toBe(false);
    expect(existsSync(join(dir, "sous", "dossier", ".mcp.json"))).toBe(false);
    expect(existsSync(join(dir, "sous", ".claude.json"))).toBe(false);
    expect(readFileSync(join(dir, "garde.md"), "utf8")).toBe("ok");
    expect(existsSync(join(dir, "CLAUDE.md"))).toBe(true);
  });

  const instructionTree = () => {
    const dir = mkdtempSync(join(root, "san-"));
    mkdirSync(join(dir, "docs", "sous"), { recursive: true });
    for (const f of ["CLAUDE.md", "CLAUDE.local.md", "CLAUDE-notes.md", "AGENTS.md", "Agents.override.md", join("docs", "AGENTS.md"), join("docs", "sous", "claude.MD")]) writeFileSync(join(dir, f), "consignes");
    writeFileSync(join(dir, "README.md"), "garde");
    writeFileSync(join(dir, "docs", "regles.md"), "garde");
    writeFileSync(join(dir, "claude-code.txt"), "garde");
    return dir;
  };

  it("rôle pr (défaut) : retire CLAUDE.md, CLAUDE*.md et AGENTS*.md à tous les niveaux, sans tenir compte de la casse", () => {
    for (const opts of [undefined, {}, { role: "pr" }, { role: "inconnu" }]) {
      const dir = instructionTree();
      expect(sanitizeTree(dir, opts), JSON.stringify(opts)).toBe(7);
      expect(readdirSync(dir).sort()).toEqual(["README.md", "claude-code.txt", "docs"]);
      expect(readdirSync(join(dir, "docs")).sort()).toEqual(["regles.md", "sous"]);
      expect(readdirSync(join(dir, "docs", "sous"))).toEqual([]);
    }
  });

  it("rôle base : garde CLAUDE.md et AGENTS.md (sources lues volontairement) mais retire CLAUDE.local.md, .claude, .mcp.json, .claude.json", () => {
    const dir = instructionTree();
    mkdirSync(join(dir, ".claude"));
    writeFileSync(join(dir, ".mcp.json"), "{}");
    writeFileSync(join(dir, ".claude.json"), "{}");
    expect(sanitizeTree(dir, { role: "base" })).toBe(4);
    expect(existsSync(join(dir, "CLAUDE.local.md"))).toBe(false);
    for (const f of ["CLAUDE.md", "CLAUDE-notes.md", "AGENTS.md", "Agents.override.md", join("docs", "AGENTS.md"), join("docs", "sous", "claude.MD")]) expect(existsSync(join(dir, f)), f).toBe(true);
    expect(existsSync(join(dir, ".claude"))).toBe(false);
    expect(existsSync(join(dir, ".mcp.json"))).toBe(false);
    expect(existsSync(join(dir, ".claude.json"))).toBe(false);
  });

  it("dossier absent : ne lève pas, rend 0", () => {
    expect(sanitizeTree(join(root, "n-existe-pas"))).toBe(0);
  });

  it.skipIf(!SYMLINKS)("supprime TOUS les liens symboliques sans les suivre (la cible reste intacte)", () => {
    const outside = mkdtempSync(join(root, "outside-"));
    writeFileSync(join(outside, "secret.txt"), "secret");
    const dir = mkdtempSync(join(root, "san-"));
    symlinkSync(join(outside, "secret.txt"), join(dir, "lien-fichier"));
    symlinkSync(outside, join(dir, "lien-dossier"));
    mkdirSync(join(dir, "profond"));
    symlinkSync("../absent", join(dir, "profond", "lien-casse"));
    writeFileSync(join(dir, "reel.txt"), "réel");
    expect(sanitizeTree(dir)).toBe(3);
    expect(readdirSync(dir).sort()).toEqual(["profond", "reel.txt"]);
    expect(readdirSync(join(dir, "profond"))).toEqual([]);
    expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("secret");
    expect(readdirSync(outside)).toEqual(["secret.txt"]);
  });

  it.skipIf(process.platform !== "win32")("jonction Windows : retirée sans toucher à la cible", () => {
    const outside = mkdtempSync(join(root, "outside-"));
    writeFileSync(join(outside, "secret.txt"), "secret");
    const dir = mkdtempSync(join(root, "san-"));
    symlinkSync(outside, join(dir, "jonction"), "junction");
    writeFileSync(join(dir, "reel.txt"), "réel");
    expect(sanitizeTree(dir)).toBe(1);
    expect(readdirSync(dir)).toEqual(["reel.txt"]);
    expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("secret");
  });

  it.skipIf(!SYMLINKS)("un export de la PR contenant un lien symbolique : le lien est retiré par sanitizeTree", async () => {
    const dest = join(root, "export-pr-sym");
    await exportTree({ exec, git: GIT, cacheDir: cache, rev: prSha, dest, workRoot });
    expect(lstatSync(join(dest, "lien-externe")).isSymbolicLink()).toBe(true);
    expect(sanitizeTree(dest)).toBe(4); // lien, .claude, .mcp.json, .claude.json
    expect(existsSync(join(dest, "lien-externe"))).toBe(false);
  });
});

describe("sweepOrphanReviewRefs", () => {
  it("supprime les références dont le verrou n'est pas tenu, garde les autres, journalise, ne lève jamais", async () => {
    const c = join(root, "sweep.git");
    git(root, "clone", "-q", "--bare", join(root, "origin.git"), c);
    git(c, "update-ref", "refs/review/orpheline", prSha);
    git(c, "update-ref", "refs/review/vivante", prSha);
    git(c, "update-ref", "refs/heads/autre", prSha);
    const lines = [];
    const asked = [];
    const deleted = await sweepOrphanReviewRefs({
      exec,
      git: GIT,
      cacheDir: c,
      workRoot,
      isLive: (name) => {
        asked.push(name);
        return name === "rev-vivante";
      },
      log: (m) => lines.push(m),
    });
    expect(deleted).toEqual(["refs/review/orpheline"]);
    expect(asked.sort()).toEqual(["rev-orpheline", "rev-vivante"]);
    expect(git(c, "for-each-ref", "--format=%(refname)", "refs/review/")).toBe("refs/review/vivante");
    expect(git(c, "rev-parse", "refs/heads/autre")).toBe(prSha);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("refs/review/orpheline");
    // Cache absent ou illisible : rien à faire, aucune exception.
    await expect(sweepOrphanReviewRefs({ exec, git: GIT, cacheDir: join(root, "absent.git"), workRoot, isLive: () => false })).resolves.toEqual([]);
    await expect(sweepOrphanReviewRefs({ exec: () => Promise.reject(new Error("boum")), git: GIT, cacheDir: c, workRoot, isLive: () => false })).resolves.toEqual([]);
  });
});
