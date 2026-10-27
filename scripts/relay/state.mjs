/**
 * État local du suivi des PR ouvertes par Claude : une fiche JSON par PR (`<état>/prs/`) et les demandes de correction
 * de CI en attente (`<état>/fix-requests/`). Écritures atomiques (fichier temporaire puis renommage). Aucune dépendance.
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** « owner/name » → « owner__name » (nom de dossier / de fichier). */
const repoDirName = (repo) => String(repo).replace("/", "__");

/** Dossier d'état : MC_STATE_DIR, sinon « state » à côté de WORK_ROOT. */
export function stateDir(env, workRoot) {
  return env?.MC_STATE_DIR || join(dirname(workRoot), "state");
}

/** Nom de fichier d'une PR : « owner__name-8.json ». */
const prFile = (dir, repo, number) => join(dir, "prs", `${repoDirName(repo)}-${Number(number)}.json`);

/** Nom de fichier sûr (aucun séparateur de chemin, aucun « .. »). */
const safeId = (id) => String(id).replace(/[^A-Za-z0-9_.-]/g, "_").replace(/\.{2,}/g, "_").slice(0, 150);

/** Lit un JSON ; `fallback` si le fichier est absent ou illisible. */
export function readJson(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

/** Écrit un JSON de façon atomique (fichier temporaire puis renommage), dossier créé au besoin, LF final. */
export function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  try {
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** Correction par défaut d'une PR. */
export const emptyFix = () => ({ attempts: 0, state: "NONE", lastAttemptAt: null, lastError: null, forSha: null });

/** Fiche d'une PR suivie, ou null. */
export function loadPr(dir, repo, number) {
  const pr = readJson(prFile(dir, repo, number), null);
  if (!pr || typeof pr !== "object") return null;
  return { ...pr, fix: { ...emptyFix(), ...(pr.fix ?? {}) } };
}

/** Enregistre la fiche d'une PR (remplace la précédente). */
export function savePr(dir, pr) {
  writeJsonAtomic(prFile(dir, pr.repo, pr.number), pr);
  return pr;
}

/** Numéro d'une PR d'après son adresse (« …/pull/8 »), ou null. */
const numberFromUrl = (url) => {
  const m = /\/pull\/(\d+)(?:[/?#]|$)/.exec(String(url ?? ""));
  return m ? Number(m[1]) : null;
};

/**
 * Note qu'une PR vient d'être ouverte par le relais. Crée la fiche ou la complète ; ne touche jamais aux compteurs
 * de correction ni aux valeurs déjà connues. `number` : explicite, sinon déduit de l'adresse.
 */
export function recordOpenedPr(dir, { repo, number, url, branch, runId = null, issueNumber = null, now = Date.now() }) {
  const n = Number.isInteger(number) ? number : numberFromUrl(url);
  if (!Number.isInteger(n)) throw new Error("numéro de PR introuvable");
  const iso = new Date(typeof now === "function" ? now() : now).toISOString();
  const existing = loadPr(dir, repo, n);
  const pr = {
    repo,
    number: n,
    url: existing?.url ?? url ?? null,
    branch: existing?.branch ?? branch ?? null,
    runId: existing?.runId ?? runId ?? null,
    issueNumber: existing?.issueNumber ?? issueNumber ?? null,
    openedAt: existing?.openedAt ?? iso,
    fix: existing?.fix ?? emptyFix(),
  };
  return savePr(dir, pr);
}

/** Toutes les PR suivies (ordre du nom de fichier). */
export function listPrs(dir) {
  let names;
  try {
    names = readdirSync(join(dir, "prs")).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const f of names) {
    const pr = readJson(join(dir, "prs", f), null);
    if (pr && typeof pr === "object" && pr.repo && Number.isInteger(pr.number)) out.push({ ...pr, fix: { ...emptyFix(), ...(pr.fix ?? {}) } });
  }
  return out;
}

const fixFile = (dir, id) => join(dir, "fix-requests", `${safeId(id)}.json`);

/** Identifiant d'une demande : « owner__name-8-1 ». */
export const fixRequestId = (repo, number, attempt) => `${repoDirName(repo)}-${number}-${attempt}`;

/**
 * Dépose une demande de correction de CI. N'écrase jamais une demande existante de même id.
 * Retourne { id, created }.
 */
export function enqueueFixRequest(dir, req) {
  const id = req.id || fixRequestId(req.repo, req.number, req.attempt);
  const path = fixFile(dir, id);
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, `${JSON.stringify({ ...req, id }, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  } catch (e) {
    if (e?.code === "EEXIST") return { id, created: false };
    throw e;
  }
  return { id, created: true };
}

/** Demandes en attente, de la plus ancienne à la plus récente. */
export function listFixRequests(dir) {
  let names;
  try {
    names = readdirSync(join(dir, "fix-requests")).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const f of names) {
    const req = readJson(join(dir, "fix-requests", f), null);
    if (req && typeof req === "object" && req.id) out.push(req);
  }
  return out.sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")) || String(a.id).localeCompare(String(b.id)));
}

/** Supprime une demande traitée (sans erreur si absente). */
export function removeFixRequest(dir, id) {
  rmSync(fixFile(dir, id), { force: true });
}

// ───────────────────────── intégrations (une fiche par dépôt) ─────────────────────────

/**
 * Dernier résultat d'intégration d'un dépôt : `<état>/integrations/<owner>__<name>.json`.
 * Contenu (écrit par integration-follow.mjs, lu par pr-follow.mjs) :
 *   { repo, signature, updatedAt, integrationBranch, defaultBranch,
 *     heads: { "<n° de PR>": "<sha de tête>" },   // les PR du lot au moment du passage
 *     pullRequests: [n° de PR intégrées],
 *     verdict: "READY_TO_MERGE"|"NEEDS_FIX"|"FAILED", notes: [texte], previewUrl: texte|null,
 *     preview: { pid, port, worktree, workDir }|null,   // site laissé en marche (MC_INTEGRATION_KEEP_RUNNING=1)
 *     failedRetries: entier, resultFile: texte|null }
 */
const integrationFile = (dir, repo) => join(dir, "integrations", `${repoDirName(repo)}.json`);

/** Fiche d'intégration d'un dépôt, ou null. */
export function loadIntegration(dir, repo) {
  const v = readJson(integrationFile(dir, repo), null);
  return v && typeof v === "object" && v.repo === repo ? v : null;
}

/** Enregistre la fiche d'intégration d'un dépôt (remplace la précédente). */
export function saveIntegration(dir, entry) {
  writeJsonAtomic(integrationFile(dir, entry.repo), entry);
  return entry;
}

/** Supprime la fiche d'intégration d'un dépôt (sans erreur si absente). */
export function removeIntegration(dir, repo) {
  rmSync(integrationFile(dir, repo), { force: true });
}

/** Toutes les fiches d'intégration (ordre du nom de fichier). */
export function listIntegrations(dir) {
  let names;
  try {
    names = readdirSync(join(dir, "integrations")).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const f of names) {
    const v = readJson(join(dir, "integrations", f), null);
    if (v && typeof v === "object" && typeof v.repo === "string") out.push(v);
  }
  return out;
}
