/**
 * Étape « intégration » du relais : logique pure (choix du lot de PR, signature, décision de relance, demandes de
 * correction, fiche d'intégration, masquage des secrets). Aucune entrée/sortie, aucune dépendance.
 */
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { isClaudeBranch } from "./worktrees.mjs";

export const VERDICTS = ["READY_TO_MERGE", "NEEDS_FIX", "FAILED"];
export const DEFAULT_INTEGRATION_BRANCH = "claude/integration";
/** Variables retirées de l'environnement du processus d'intégration (git garde GH_TOKEN, PATH, HOME). */
export const STRIPPED_ENV = ["INGEST_TOKEN", "AGENT_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"];
export const NOTE_MAX_CHARS = 300;
export const NOTES_MAX = 10;
export const FIX_LOG_MAX_CHARS = 8 * 1024;

// ───────────────────────── masquage ─────────────────────────

/** Masque les secrets courants d'un texte (jetons GitHub / Anthropic / npm, en-têtes Authorization, --token, URL à mot de passe). */
export function maskSecrets(text) {
  return String(text ?? "")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{16,}/g, "***")
    .replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, "***")
    .replace(/\bsk-ant-[A-Za-z0-9_-]{8,}/g, "***")
    .replace(/\bnpm_[A-Za-z0-9]{16,}/g, "***")
    .replace(/(authorization\s*[:=]\s*)(?:(?:bearer|basic|token)\s+)?[^\s"',;]+/gi, "$1***")
    .replace(/(--token(?:=|\s+))\S+/gi, "$1***")
    .replace(/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/gi, "$1***@");
}

/** Texte masqué, espaces réduits, tronqué à `max` caractères. */
export function cleanNote(text, max = NOTE_MAX_CHARS) {
  const s = maskSecrets(text).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

// ───────────────────────── configuration ─────────────────────────

const FALSY = new Set(["0", "false", "off", "non", "no"]);
const TRUTHY = new Set(["1", "true", "on", "oui", "yes"]);
const flag = (raw, fallback) => {
  const v = String(raw ?? "").trim().toLowerCase();
  if (TRUTHY.has(v)) return true;
  if (FALSY.has(v)) return false;
  return fallback;
};
const intIn = (raw, fallback, min, max = Infinity) => {
  const s = String(raw ?? "").trim();
  const n = Number(s);
  return s !== "" && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Variables d'environnement → configuration, ou { error }. `defaults` : { script, workRoot }. */
export function parseConfig(env, defaults) {
  const branch = String(env.MC_INTEGRATION_BRANCH ?? "").trim() || DEFAULT_INTEGRATION_BRANCH;
  if (!isClaudeBranch(branch, "main") || branch.length > 100) return { error: `MC_INTEGRATION_BRANCH doit être une branche « claude/… » valide (reçu : ${cleanNote(branch, 60)}).` };
  const totalMin = intIn(env.MC_INTEGRATION_TOTAL_MIN, 30, 1);
  return {
    enabled: flag(env.MC_INTEGRATION_ENABLED, true),
    integrationBranch: branch,
    keepRunning: flag(env.MC_INTEGRATION_KEEP_RUNNING, false),
    maxPerCycle: intIn(env.MC_INTEGRATION_MAX_PER_CYCLE, 2, 1, 5),
    allowNoCi: flag(env.MC_INTEGRATION_ALLOW_NO_CI, false),
    retryMin: intIn(env.MC_INTEGRATION_FAILED_RETRY_MIN, 60, 0),
    maxRetries: intIn(env.MC_INTEGRATION_FAILED_MAX_RETRIES, 3, 0),
    maxAttempts: intIn(env.MC_PR_FIX_MAX_ATTEMPTS, 2, 0),
    totalMin,
    timeoutMs: (totalMin + 5) * 60_000,
    script: String(env.MC_INTEGRATE_SCRIPT ?? "").trim() || defaults.script,
    workRoot: String(env.MC_INTEGRATION_WORK_ROOT ?? "").trim() || defaults.workRoot,
  };
}

/** Environnement du processus d'intégration : celui du relais moins les jetons du dashboard et de Claude. */
export function childEnv(env, extra = {}) {
  const out = { ...env };
  for (const k of STRIPPED_ENV) delete out[k];
  return { ...out, ...extra };
}

// ───────────────────────── choix du lot ─────────────────────────

const isOpenClaude = (pr, integrationBranch) =>
  pr && pr.state === "OPEN" && typeof pr.branch === "string" && pr.branch.startsWith("claude/") && pr.branch !== integrationBranch;

/** Raisons pour lesquelles une PR n'est pas verte (liste vide = verte). */
export function blockers(pr, { allowNoCi = false } = {}) {
  const out = [];
  const ci = pr.ci?.state ?? "NONE";
  if (ci === "FAILURE") out.push("CI en échec");
  else if (ci === "PENDING") out.push("CI en cours");
  else if (ci === "NONE" && !allowNoCi) out.push("aucun contrôle CI");
  if (pr.hasConflicts) out.push(`conflit avec ${pr.baseBranch ?? "la base"}`);
  if (pr.reviews?.decision === "CHANGES_REQUESTED") out.push("modifications demandées");
  if (pr.fix?.state === "QUEUED" || pr.fix?.state === "RUNNING") out.push("correction en cours");
  return out;
}

/**
 * Lot d'un dépôt à partir des PR normalisées. Voir le cahier des charges : brouillons ignorés, correction épuisée et
 * autre base exclues (notes), toutes les autres doivent être vertes.
 * @returns {{ready:boolean, empty:boolean, base:string|null, eligible:object[], blocked:{pr:number,reason:string}[], notes:string[]}}
 */
export function selectLot({ prs, integrationBranch = DEFAULT_INTEGRATION_BRANCH, allowNoCi = false }) {
  const notes = [];
  const candidates = [];
  for (const pr of (Array.isArray(prs) ? prs : []).filter((p) => isOpenClaude(p, integrationBranch)).sort((a, b) => a.number - b.number)) {
    if (pr.draft) continue;
    if (pr.status === "FAILED") {
      notes.push(`PR #${pr.number} exclue : correction épuisée`);
      continue;
    }
    candidates.push(pr);
  }
  const counts = new Map();
  for (const pr of candidates) counts.set(pr.baseBranch ?? "", (counts.get(pr.baseBranch ?? "") ?? 0) + 1);
  const base = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

  const eligible = [];
  const blocked = [];
  for (const pr of candidates) {
    if ((pr.baseBranch ?? "") !== base) {
      notes.push(`PR #${pr.number} exclue : branche de base ${pr.baseBranch ?? "inconnue"} (lot sur ${base})`);
      continue;
    }
    const reasons = blockers(pr, { allowNoCi });
    if (reasons.length) blocked.push({ pr: pr.number, reason: reasons.join(", ") });
    else eligible.push(pr);
  }
  return { ready: eligible.length > 0 && blocked.length === 0, empty: eligible.length === 0 && blocked.length === 0, base: base || null, eligible, blocked, notes };
}

/**
 * Signature du lot : sha1 de `numéro@headSha` (triés) + branche de base et son commit. Avec le commit, une correction
 * fusionnée sur la base (fichier de verrouillage, configuration…) relance le lot sans attendre le délai d'un échec.
 */
export function lotSignature(eligible, base, baseSha = "") {
  const lines = (eligible ?? []).map((p) => `${p.number}@${p.headSha ?? ""}`).sort();
  return createHash("sha1").update(`${lines.join("\n")}\n${base ?? ""}${baseSha ? `@${baseSha}` : ""}`).digest("hex");
}

/** Branche de base interrogeable sans risque dans un chemin d'API (mêmes caractères que isClaudeBranch). */
export const isSafeBaseBranch = (base) =>
  typeof base === "string" && base.length > 0 && base.length <= 100 && /^[A-Za-z0-9._/-]+$/.test(base) && !base.includes("..") && !base.startsWith("/") && !base.endsWith("/");

/**
 * Faut-il (re)lancer l'intégration ? Retourne { run, reason, failedRetries } (failedRetries : valeur à enregistrer
 * si l'on lance).
 */
export function shouldRun({ entry, signature, now = Date.now(), retryMin = 60, maxRetries = 3 }) {
  if (!entry) return { run: true, reason: "premier passage", failedRetries: 0 };
  if (entry.signature !== signature) return { run: true, reason: "lot modifié", failedRetries: 0 };
  const retries = Number.isInteger(entry.failedRetries) ? entry.failedRetries : 0;
  if (entry.verdict === "FAILED") {
    const at = Date.parse(entry.updatedAt ?? "");
    const old = Number.isFinite(at) ? now - at > retryMin * 60_000 : true;
    if (retries >= maxRetries) return { run: false, reason: `échec inchangé, ${retries} nouvel(s) essai(s) déjà faits`, failedRetries: retries };
    if (!old) return { run: false, reason: `échec récent, nouvel essai dans moins de ${retryMin} min`, failedRetries: retries };
    return { run: true, reason: `nouvel essai après échec (${retries + 1}/${maxRetries})`, failedRetries: retries + 1 };
  }
  return { run: false, reason: `lot inchangé (verdict ${entry.verdict})`, failedRetries: retries };
}

// ───────────────────────── résultat de integrate.mjs ─────────────────────────

/**
 * Sortie du processus + JSON lu → verdict. Ne lève jamais.
 * @returns {{verdict:string, result:object|null, extraNotes:string[]}}
 */
export function outcomeFromRun({ code, timedOut = false, result = null, stderrTail = "" }) {
  const valid = result && typeof result === "object" && VERDICTS.includes(result.verdict) ? result : null;
  if (timedOut) return { verdict: "FAILED", result: valid, extraNotes: ["délai dépassé : intégration interrompue"] };
  if (code !== 0) {
    const last = String(stderrTail ?? "").trim().split("\n").filter(Boolean).slice(-1)[0];
    return { verdict: "FAILED", result: valid, extraNotes: [`integrate.mjs terminé avec le code ${code}${last ? ` (${cleanNote(last, 160)})` : ""}`] };
  }
  if (!valid) return { verdict: "FAILED", result: null, extraNotes: ["résultat d'intégration illisible"] };
  return { verdict: valid.verdict, result: valid, extraNotes: [] };
}

/** Numéros des PR du lot dont la branche est « integree » dans le résultat. */
export function integratedPrs(result, lot) {
  const done = new Set((Array.isArray(result?.branches) ? result.branches : []).filter((b) => b?.status === "integree").map((b) => b.name));
  return (lot ?? []).filter((p) => done.has(p.branch));
}

/** Fiche d'intégration (format documenté dans state.mjs). */
export function buildEntry({ repo, signature, now, integrationBranch, base, lot, outcome, failedRetries, resultFile, extraNotes = [] }) {
  const result = outcome.result;
  const raw = [...(Array.isArray(result?.reasons) ? result.reasons : []), ...(Array.isArray(result?.notes) ? result.notes : []), ...outcome.extraNotes]
    .map((n) => cleanNote(n))
    .filter(Boolean);
  const extras = extraNotes.map((n) => cleanNote(n)).filter(Boolean);
  const notes = [...raw.slice(0, Math.max(0, NOTES_MAX - extras.length)), ...extras].slice(0, NOTES_MAX);
  const prev = result?.preview && typeof result.preview === "object" ? result.preview : null;
  const kept = prev?.keptRunning === true && Number.isInteger(prev.pid) && typeof prev.worktree === "string";
  return {
    repo,
    signature,
    updatedAt: new Date(typeof now === "function" ? now() : now).toISOString(),
    integrationBranch: result?.integrationBranch ?? integrationBranch,
    defaultBranch: base,
    heads: Object.fromEntries((lot ?? []).map((p) => [String(p.number), p.headSha ?? null])),
    pullRequests: integratedPrs(result, lot).map((p) => p.number).sort((a, b) => a - b),
    verdict: outcome.verdict,
    notes,
    previewUrl: typeof prev?.url === "string" && /^https?:\/\//.test(prev.url) ? prev.url : null,
    preview: kept ? { pid: prev.pid, port: Number.isInteger(prev.port) ? prev.port : null, worktree: prev.worktree, workDir: dirname(prev.worktree) } : null,
    failedRetries,
    resultFile: resultFile ?? null,
  };
}

// ───────────────────────── demandes de correction ─────────────────────────

const boundLog = (text) => maskSecrets(text).slice(0, FIX_LOG_MAX_CHARS);

/**
 * Cibles des demandes de correction d'un verdict NEEDS_FIX.
 * `lot` : PR éligibles normalisées (fix = fiche de la PR). Une PR en conflit est toujours ciblée ; les nouvelles erreurs
 * SEO ne le sont que si une seule PR a été intégrée.
 * @returns {{requests:{pr:object, attempt:number, failures:object[]}[], exhausted:object[], waiting:object[], notes:string[]}}
 */
export function planFixRequests({ result, lot, base, maxAttempts = 2 }) {
  const out = { requests: [], exhausted: [], waiting: [], notes: [] };
  if (!result || !(maxAttempts > 0)) return out;
  const byBranch = new Map((lot ?? []).map((p) => [p.branch, p]));
  const failuresBy = new Map(); // n° de PR → failures[]
  const add = (pr, failure) => failuresBy.set(pr.number, [...(failuresBy.get(pr.number) ?? []), failure]);

  for (const c of Array.isArray(result.conflicts) ? result.conflicts : []) {
    const pr = byBranch.get(c?.branch);
    if (!pr) continue;
    const files = (Array.isArray(c.files) ? c.files : []).map(String).join(", ");
    add(pr, { name: `Conflit d'intégration avec ${base ?? pr.baseBranch ?? "la base"}`, url: null, logTail: boundLog(`Fichiers en conflit : ${files}`) });
  }

  const cmp = result.comparison;
  const issues = cmp && cmp.hasBaseline !== false ? cmp.newIssues : result.smoke?.issues;
  const errors = (Array.isArray(issues) ? issues : []).filter((i) => i?.level === "error");
  if (errors.length) {
    const done = integratedPrs(result, lot);
    if (done.length === 1) {
      const text = errors.slice(0, 40).map((i) => `[erreur] ${i.path ?? "/"} : ${i.code ?? "?"} - ${i.message ?? ""}`).join("\n");
      add(done[0], { name: "Nouvelles erreurs SEO après intégration", url: null, logTail: boundLog(text) });
    } else {
      out.notes.push("attribution impossible : plusieurs PR intégrées");
    }
  }

  for (const n of [...failuresBy.keys()].sort((a, b) => a - b)) {
    const pr = (lot ?? []).find((p) => p.number === n);
    const fix = pr.fix ?? {};
    const attempts = Number(fix.attempts) || 0;
    if (fix.state === "QUEUED" || fix.state === "RUNNING") out.waiting.push(pr);
    else if (attempts >= maxAttempts) out.exhausted.push(pr);
    else out.requests.push({ pr, attempt: attempts + 1, failures: failuresBy.get(n) });
  }
  return out;
}
