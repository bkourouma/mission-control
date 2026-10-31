/**
 * Préparation du dossier de travail du vérificateur d'une pull request (run PR_REVIEW) : le commit exact de la PR (`pr/`), la
 * branche par défaut (`base/`), le diff et la liste des fichiers modifiés. Tout est exporté depuis le cache git SANS worktree
 * (index temporaire hors du dossier exporté) : aucun .git, aucune configuration du dépôt visibles par Claude.
 *
 * Aucune dépendance vers relay-claude.mjs : `exec` (signature de proc.mjs), `git` (tableau de commande) et les chemins sont
 * reçus en paramètres, pour être testables avec un vrai git local.
 */
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shortError } from "./proc.mjs";

/** Taille maximale du diff remis à Claude (caractères). */
export const MAX_DIFF_CHARS = 300_000;

/** Un commit complet : 40 (SHA-1) ou 64 (SHA-256) hexadécimaux minuscules. */
export const isSafeHeadSha = (s) => typeof s === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);

/** Identifiant de run réduit à [A-Za-z0-9_-] ; lève s'il ne reste rien. */
function sanitizeRunId(runId) {
  const key = String(runId ?? "").replace(/[^A-Za-z0-9_-]/g, "");
  if (!key) throw new Error("Identifiant de run inutilisable pour nommer le dossier de vérification.");
  return key;
}

/** Dossier de travail du vérificateur : `rev-<id assaini>`. */
export const reviewDirName = (runId) => `rev-${sanitizeRunId(runId)}`;

/** Clé de la référence temporaire du run dans le cache : `refs/review/<clé>`. */
export const reviewRunKey = (runId) => sanitizeRunId(runId);

const reviewRef = (runKey) => `refs/review/${runKey}`;

/**
 * Récupère la tête ACTUELLE de la pull request (`refs/pull/<n>/head`) du dépôt d'origine dans `refs/review/<runKey>` du cache.
 * @returns {Promise<string>} le SHA du commit (minuscules)
 */
export async function fetchPullHead({ exec, git, cacheDir, workRoot, prNumber, runKey }) {
  const n = Number(prNumber);
  if (!Number.isInteger(n) || n <= 0) throw new Error("numéro de pull request invalide");
  const ref = reviewRef(runKey);
  const f = await exec(git, ["-C", cacheDir, "fetch", "--no-tags", "origin", `+refs/pull/${n}/head:${ref}`], { cwd: workRoot });
  if (f.code !== 0) throw new Error(`récupération de la pull request n°${n} impossible : ${shortError(f.stderr || f.stdout)}`);
  const r = await exec(git, ["-C", cacheDir, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: workRoot });
  return r.code === 0 ? r.stdout.trim().toLowerCase() : "";
}

/** Le commit demandé doit être EXACTEMENT la tête de la PR : sinon le run échoue (jamais de vérification d'un autre commit). */
export function assertExactHead(fetchedSha, headSha) {
  const fetched = String(fetchedSha ?? "").trim().toLowerCase();
  if (!fetched) throw new Error("commit introuvable : la pull request n'a pas de tête lisible");
  if (fetched !== String(headSha ?? "").trim().toLowerCase()) throw new Error("le commit demandé n'est plus la tête de la pull request");
}

/**
 * Exporte l'arbre de `rev` du cache dans `dest`, sans worktree : index temporaire (hors de `dest`) + `read-tree` + `checkout-index`.
 * Rien d'autre que les fichiers suivis n'est écrit (ni .git, ni configuration).
 */
export async function exportTree({ exec, git, cacheDir, rev, dest, workRoot }) {
  mkdirSync(dest, { recursive: true });
  const indexFile = join(tmpdir(), `mc-review-index-${randomBytes(8).toString("hex")}`);
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  try {
    const base = ["--git-dir", cacheDir, "--work-tree", dest];
    const rt = await exec(git, [...base, "read-tree", rev], { cwd: workRoot, env });
    if (rt.code !== 0) throw new Error(`lecture de l'arbre ${rev.slice(0, 40)} impossible : ${shortError(rt.stderr || rt.stdout)}`);
    const co = await exec(git, [...base, "checkout-index", "-a", "-f"], { cwd: workRoot, env });
    if (co.code !== 0) throw new Error(`export de l'arbre ${rev.slice(0, 40)} impossible : ${shortError(co.stderr || co.stdout)}`);
  } finally {
    rmSync(indexFile, { force: true });
  }
}

const isConfigName = (n) => n === ".claude" || n === ".claude.json" || n === ".mcp.json";
/** Fichiers de consignes que Claude Code charge tout seul : CLAUDE.md, CLAUDE*.md, AGENTS*.md (nom en minuscules). */
const isInstructionFile = (n) => /^(?:claude|agents).*\.md$/.test(n);

/**
 * Retire de l'arbre exporté tout ce qui permettrait à Claude de sortir du dossier, de changer sa configuration ou de charger des
 * consignes d'un arbre non fiable : TOUS les liens symboliques, tout élément nommé `.claude`, `.claude.json`, `.mcp.json`, et selon le rôle :
 *   - "pr" (défaut, arbre non fiable de la PR) : aussi tout fichier CLAUDE.md, CLAUDE*.md, AGENTS*.md, à tous les niveaux (leur contenu
 *     reste visible comme donnée dans diff.patch) ;
 *   - "base" (branche par défaut, source des règles lue volontairement) : garde CLAUDE.md / AGENTS.md mais retire `CLAUDE.local.md`.
 * Ne suit jamais un lien, ne lève jamais.
 * @param {string} dir
 * @param {{role?: "pr"|"base"}} [options] rôle inconnu = "pr" (défaut sûr)
 * @returns {number} nombre d'éléments retirés
 */
export function sanitizeTree(dir, options) {
  const isBase = options?.role === "base";
  const forbidden = (name) => {
    const n = name.toLowerCase();
    if (isConfigName(n)) return true;
    return isBase ? n === "claude.local.md" : isInstructionFile(n);
  };
  let removed = 0;
  const walk = (current) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(current, entry.name);
      try {
        let isLink = entry.isSymbolicLink();
        if (!isLink) {
          try {
            isLink = lstatSync(path).isSymbolicLink(); // jonction Windows & co
          } catch {
            /* disparu */
          }
        }
        if (isLink || forbidden(entry.name)) {
          rmSync(path, { recursive: true, force: true });
          removed++;
        } else if (entry.isDirectory()) {
          walk(path);
        }
      } catch {
        /* élément illisible : on passe au suivant */
      }
    }
  };
  walk(dir);
  return removed;
}

/**
 * Diff de la PR contre la branche par défaut (`<baseRef>...<headSha>`, renommages détectés, sans couleur ni programme externe),
 * tronqué à 300 000 caractères, et liste `--name-status` du même diff.
 * @returns {Promise<{diff:string,files:string}>}
 */
export async function buildDiff({ exec, git, cacheDir, workRoot, baseRef, headSha }) {
  const range = `${baseRef}...${headSha}`;
  const common = ["--git-dir", cacheDir, "diff", "-M", "--no-color", "--no-ext-diff", "--no-textconv"];
  const d = await exec(git, [...common, range], { cwd: workRoot });
  if (d.code !== 0) throw new Error(`diff de la pull request impossible : ${shortError(d.stderr || d.stdout)}`);
  const f = await exec(git, [...common, "--name-status", range], { cwd: workRoot });
  if (f.code !== 0) throw new Error(`liste des fichiers de la pull request impossible : ${shortError(f.stderr || f.stdout)}`);
  const diff = d.stdout.length > MAX_DIFF_CHARS ? `${d.stdout.slice(0, MAX_DIFF_CHARS)}\n[diff tronqué]\n` : d.stdout;
  return { diff, files: f.stdout };
}

/** Supprime `refs/review/<runKey>` du cache. Ne lève jamais. */
export async function cleanupReviewRefs({ exec, git, cacheDir, workRoot, runKey }) {
  try {
    await exec(git, ["-C", cacheDir, "update-ref", "-d", reviewRef(runKey)], { cwd: workRoot });
  } catch {
    /* ne jamais lever */
  }
}

/**
 * Supprime les références `refs/review/*` d'un cache dont le verrou `rev-<clé>` n'est plus tenu (run interrompu avant son nettoyage).
 * `isLive(nomDuVerrou)` dit si le porteur du verrou est encore vivant. Ne lève jamais.
 * @returns {Promise<string[]>} noms des références supprimées
 */
export async function sweepOrphanReviewRefs({ exec, git, cacheDir, workRoot, isLive, log = () => {} }) {
  const deleted = [];
  try {
    const listed = await exec(git, ["-C", cacheDir, "for-each-ref", "--format=%(refname)", "refs/review/"], { cwd: workRoot });
    if (listed.code !== 0) return deleted;
    for (const ref of listed.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) {
      try {
        if (!ref.startsWith("refs/review/")) continue;
        const key = ref.slice("refs/review/".length);
        if (isLive(`rev-${key}`)) continue;
        const r = await exec(git, ["-C", cacheDir, "update-ref", "-d", ref], { cwd: workRoot });
        if (r.code === 0) {
          deleted.push(ref);
          log(`Référence de vérification orpheline supprimée : ${ref} (${cacheDir})`);
        }
      } catch {
        /* une référence récalcitrante ne bloque pas les suivantes */
      }
    }
  } catch {
    /* ne jamais lever */
  }
  return deleted;
}
