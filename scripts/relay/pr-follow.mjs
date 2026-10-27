#!/usr/bin/env node
/**
 * Suivi des PR ouvertes par Claude (branches `claude/*`) → Mission Control.
 *
 *   1. relève, avec la CLI `gh`, les PR `claude/*` des dépôts suivis (ouvertes + fermées/fusionnées récemment)
 *   2. dépose une demande de correction dans <STATE_DIR>/fix-requests/ quand la CI est rouge (au plus 2 tentatives par PR)
 *   3. POST {DASHBOARD_URL}/api/seo/superviseur/pr-status  (Authorization: Bearer <AGENT_TOKEN>), une requête par cycle
 *
 * Variables d'environnement :
 *   DASHBOARD_URL             adresse du dashboard (défaut http://127.0.0.1:3200)
 *   AGENT_TOKEN               jeton de l'agent (jamais affiché) ; absent : aucun envoi, mais le suivi et les corrections fonctionnent
 *   INGEST_TOKEN              jeton du webhook, facultatif : sert à lire la liste des dépôts (GET /api/ingest/repos)
 *   GH_CMD                    commande gh (défaut « gh »)
 *   WORK_ROOT                 dossier de travail du relais (défaut ~/mc-claude/work)
 *   MC_STATE_DIR              dossier d'état (défaut « state » à côté de WORK_ROOT)
 *   MC_PR_FIX_MAX_ATTEMPTS    tentatives de correction par PR (défaut 2 ; 0 = ne jamais lancer de correction)
 *   MC_PR_FOLLOW_REPOS        dépôts à suivre en plus, séparés par des virgules
 *   MC_PR_FOLLOW_DAYS         fenêtre des PR fermées/fusionnées (défaut 14 jours)
 *   MC_PR_FIX_MAX_MINUTES     durée maximale d'une correction (défaut 30) : sans réponse après ce délai + 10 min, la demande est périmée
 *
 * Un seul suivi à la fois : verrou « pr-follow » dans <STATE_DIR>/locks (hors --dry-run) ; s'il est tenu, le cycle est sauté.
 * Options : --dry-run (n'envoie rien, n'écrit aucune demande, affiche le JSON) · --repo owner/name (un seul dépôt)
 * Code de sortie : 0 (y compris route absente, jeton refusé, dashboard injoignable : le cycle suivant réessaie) ; 2 = mauvais usage.
 *
 * Node >= 20, aucune dépendance. Appels sans shell.
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tryAcquire } from "./locks.mjs";
import { buildStatusPayload, decideFix, failedRunId, isFixStale, MAX_FIX_ATTEMPTS, normalizePr, PR_JSON_FIELDS, selectIntegrations } from "./pr-follow-lib.mjs";
import { exec as defaultExec, REPO_RE, shortError, splitCommand } from "./proc.mjs";
import { enqueueFixRequest, fixRequestId, listIntegrations, listPrs, loadPr, recordOpenedPr, removeFixRequest, savePr, stateDir } from "./state.mjs";
import { limitsFor } from "./tools.mjs";

const DEFAULT_URL = "http://127.0.0.1:3200";
const HTTP_TIMEOUT_MS = 30_000;
const GH_TIMEOUT_MS = 60_000;
const LOG_TAIL_BYTES = 8 * 1024;
const MAX_LOGGED_FAILURES = 3;
const DAY_MS = 24 * 3600 * 1000;
const LOCK_STALE_MS = 15 * 60_000;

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

/** Entier >= `min` lu dans l'environnement, sinon `fallback`. */
function intEnv(raw, fallback, min) {
  const n = Number(String(raw ?? "").trim());
  return raw !== undefined && String(raw).trim() !== "" && Number.isInteger(n) && n >= min ? n : fallback;
}

/** Les 8 derniers Ko d'un texte. */
const tail = (text) => {
  const s = String(text ?? "");
  const buf = Buffer.from(s, "utf8");
  return buf.length <= LOG_TAIL_BYTES ? s : buf.subarray(buf.length - LOG_TAIL_BYTES).toString("utf8");
};

/** La PR est-elle dans la fenêtre de suivi ? (ouverte, ou fermée/fusionnée depuis moins de `days` jours) */
function inWindow(raw, now, days) {
  if (String(raw.state).toUpperCase() === "OPEN") return true;
  const t = Date.parse(raw.mergedAt || raw.closedAt || raw.updatedAt || "");
  return Number.isFinite(t) && now - t < days * DAY_MS;
}

/** Fiche à enregistrer pour une PR (créée si elle n'existait pas) avec la correction mise à jour. */
function saveFix(dir, pr, tracked, fix) {
  const base = tracked ?? recordOpenedPr(dir, { repo: pr.repo, number: pr.number, url: pr.url, branch: pr.branch, runId: pr.runId, issueNumber: pr.issueNumber, now: Date.parse(pr.createdAt) || Date.now() });
  return savePr(dir, { ...base, fix: { ...base.fix, ...fix } });
}

/** Journal d'un contrôle en échec (texte brut, 8 Ko de fin), ou undefined. Les erreurs sont ignorées. */
async function failureLog(exec, ghParts, repo, runId) {
  if (!runId) return undefined;
  try {
    const r = await exec(ghParts, ["run", "view", runId, "--repo", repo, "--log-failed"], { timeoutMs: GH_TIMEOUT_MS });
    if (r.code !== 0 || !r.stdout.trim()) return undefined;
    return tail(r.stdout);
  } catch {
    return undefined;
  }
}

/**
 * Envoie le rapport. Ne lève jamais : retourne { ok, status?, message }.
 * 404 = route pas encore disponible ; 401/403 = jeton refusé ; erreur réseau = dashboard injoignable.
 */
async function postStatus({ fetchImpl, base, token, payload, redact }) {
  let res;
  try {
    res = await fetchImpl(`${base}/api/seo/superviseur/pr-status`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
  } catch (e) {
    return { ok: false, message: redact(`dashboard injoignable (${base}) : ${e?.cause?.code ?? e?.message ?? e}`) };
  }
  if (res.status === 404) return { ok: false, status: 404, message: "route pas encore disponible sur le dashboard (404) : envoi ignoré" };
  if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, message: `jeton refusé par le dashboard (${res.status}) : vérifie AGENT_TOKEN` };
  if (!res.ok) return { ok: false, status: res.status, message: `dashboard : HTTP ${res.status}` };
  return { ok: true, status: res.status, message: "état envoyé" };
}

/** Point d'entrée testable : renvoie le code de sortie. */
export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  log = console.log,
  logError = console.error,
  fetchImpl = globalThis.fetch,
  exec = defaultExec,
  now = Date.now,
} = {}) {
  const opts = parseArgs(argv);
  if (opts.error) {
    logError(opts.error);
    return 2;
  }
  const secrets = [env.AGENT_TOKEN, env.INGEST_TOKEN].map((s) => (s ?? "").trim()).filter(Boolean);
  const redact = (s) => secrets.reduce((acc, t) => acc.split(t).join("***"), String(s));
  const out = (m) => log(redact(m));
  const err = (m) => logError(redact(m));

  const ghParts = splitCommand(env.GH_CMD || "gh");
  if (ghParts.length === 0) {
    err("GH_CMD est vide.");
    return 2;
  }
  const workRoot = env.WORK_ROOT || join(homedir(), "mc-claude", "work");
  const dir = stateDir(env, workRoot);
  const base = (env.DASHBOARD_URL || DEFAULT_URL).replace(/\/+$/, "");
  const agentToken = (env.AGENT_TOKEN ?? "").trim();
  const maxAttempts = intEnv(env.MC_PR_FIX_MAX_ATTEMPTS, MAX_FIX_ATTEMPTS, 0);
  const days = intEnv(env.MC_PR_FOLLOW_DAYS, 14, 1);
  const nowMs = now();

  let lock = null;
  if (!opts.dryRun) {
    lock = tryAcquire(join(dir, "locks"), "pr-follow", { staleMs: LOCK_STALE_MS, info: { kind: "pr-follow" } });
    if (!lock.acquired) {
      out("pr-follow déjà en cours, on saute");
      return 0;
    }
  }
  try {
    return await followCycle({ opts, env, out, err, fetchImpl, exec, ghParts, dir, base, agentToken, maxAttempts, days, nowMs, redact, secrets });
  } finally {
    lock?.release();
  }
}

/** Un cycle de suivi (le verrou est tenu par l'appelant). Renvoie le code de sortie. */
async function followCycle({ opts, env, out, err, fetchImpl, exec, ghParts, dir, base, agentToken, maxAttempts, days, nowMs, redact, secrets }) {
  // 1. Dépôts suivis
  const repoSet = new Set();
  if (opts.repo) repoSet.add(opts.repo);
  else {
    for (const r of String(env.MC_PR_FOLLOW_REPOS ?? "").split(",")) if (r.trim()) repoSet.add(r.trim());
    for (const pr of listPrs(dir)) repoSet.add(pr.repo);
    const ingestToken = (env.INGEST_TOKEN ?? "").trim();
    if (ingestToken && typeof fetchImpl === "function") {
      try {
        const res = await fetchImpl(`${base}/api/ingest/repos`, { headers: { Authorization: `Bearer ${ingestToken}` }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
        if (res.ok) for (const r of (await res.json())?.repos ?? []) if (typeof r === "string") repoSet.add(r);
      } catch {
        /* facultatif : la liste locale suffit */
      }
    }
  }
  const repos = [...repoSet].filter((r) => {
    if (REPO_RE.test(r)) return true;
    out(`${r} : ignoré (nom invalide)`);
    return false;
  });
  if (repos.length === 0) {
    out("Aucun dépôt à suivre (MC_PR_FOLLOW_REPOS, --repo ou PR déjà suivies).");
    return 0;
  }

  // Péremption : une demande « en cours » que le relais n'a jamais traitée repasse en échec et sa demande est retirée.
  if (!opts.dryRun) {
    const { maxMs } = limitsFor("PR_FIX", env);
    for (const t of listPrs(dir)) {
      if (!isFixStale(t.fix, { now: nowMs, maxMs })) continue;
      removeFixRequest(dir, fixRequestId(t.repo, t.number, t.fix.attempts));
      savePr(dir, { ...t, fix: { ...t.fix, state: "FAILED", lastError: "demande de correction périmée (aucune réponse du relais)" } });
      out(`${t.repo}#${t.number} : demande de correction périmée (aucune réponse du relais)`);
    }
  }

  // 2. Relevé, décision de correction
  const pullRequests = [];
  const okRepos = new Set();
  let relevant = 0;
  let enqueued = 0;
  for (const repo of repos) {
    const r = await exec(ghParts, ["pr", "list", "--repo", repo, "--state", "all", "--limit", "100", "--json", PR_JSON_FIELDS], { timeoutMs: GH_TIMEOUT_MS });
    let list;
    try {
      if (r.code !== 0) throw new Error(shortError(r.stderr, ...secrets));
      list = JSON.parse(r.stdout || "[]");
      if (!Array.isArray(list)) throw new Error("réponse gh inattendue");
    } catch (e) {
      out(`${repo} : ignoré (${shortError(e.message, ...secrets)})`);
      continue;
    }
    relevant++;
    okRepos.add(repo);
    for (const raw of list) {
      if (!inWindow(raw, nowMs, days)) continue;
      const tracked = loadPr(dir, repo, raw.number);
      let pr = normalizePr({ raw, repo, tracked, maxAttempts });
      if (!pr) continue;
      const fixState = tracked?.fix ?? { attempts: 0, state: "NONE", forSha: null };
      const decision = decideFix({ pr, maxAttempts, fix: fixState });

      if (decision.action === "enqueue") {
        const attempt = fixState.attempts + 1;
        if (opts.dryRun) {
          out(`${repo}#${pr.number} : CI rouge, une demande de correction (tentative ${attempt}/${maxAttempts}) serait déposée (dry-run)`);
        } else {
          const runIds = [...new Set(pr.ci.failedChecks.map((c) => failedRunId(c.url)).filter(Boolean))];
          const logs = new Map();
          for (const id of runIds.slice(0, MAX_LOGGED_FAILURES)) logs.set(id, await failureLog(exec, ghParts, repo, id));
          const failures = pr.ci.failedChecks.slice(0, 10).map((c) => {
            const logTail = logs.get(failedRunId(c.url));
            return logTail ? { name: c.name, url: c.url, logTail } : { name: c.name, url: c.url };
          });
          const createdAt = new Date(nowMs).toISOString();
          enqueueFixRequest(dir, {
            id: fixRequestId(repo, pr.number, attempt),
            repo,
            number: pr.number,
            url: pr.url,
            branch: pr.branch,
            baseBranch: pr.baseBranch,
            headSha: pr.headSha,
            attempt,
            maxAttempts,
            createdAt,
            failures,
          });
          const saved = saveFix(dir, pr, tracked, { attempts: attempt, state: "QUEUED", lastAttemptAt: createdAt, lastError: null, forSha: pr.headSha });
          pr = normalizePr({ raw, repo, tracked: saved, maxAttempts });
          enqueued++;
          out(`${repo}#${pr.number} : CI rouge, demande de correction déposée (tentative ${attempt}/${maxAttempts})`);
        }
      } else if (decision.action === "exhausted") {
        if (!opts.dryRun && tracked?.fix?.state !== "EXHAUSTED") saveFix(dir, pr, tracked, { state: "EXHAUSTED" });
        pr = normalizePr({ raw, repo, tracked: { ...(tracked ?? {}), fix: { ...fixState, state: "EXHAUSTED" } }, maxAttempts });
        out(`${repo}#${pr.number} : correction épuisée (${decision.reason})`);
      }
      pullRequests.push(pr);
    }
  }

  // Fiches d'intégration fraîches des dépôts relevés ce cycle (relevé en échec : rien n'est envoyé pour ce dépôt).
  const integrations = selectIntegrations(listIntegrations(dir).filter((e) => okRepos.has(e?.repo)), pullRequests);
  const payload = buildStatusPayload({ pullRequests, integrations, now: nowMs });
  out(`${pullRequests.length} PR claude/* suivie(s), ${enqueued} demande(s) de correction déposée(s), ${integrations.length} intégration(s) jointe(s).`);

  // 3. Envoi
  if (opts.dryRun) {
    out(JSON.stringify(payload, null, 2));
    out("Bilan (dry-run) : rien envoyé, aucune demande écrite.");
    return 0;
  }
  if (relevant === 0) {
    out("Aucun dépôt relevé : rien à envoyer.");
    return 0;
  }
  if (!agentToken) {
    out("AGENT_TOKEN absent : état non envoyé au dashboard (le suivi et les demandes de correction continuent).");
    return 0;
  }
  if (typeof fetchImpl !== "function") {
    err("fetch indisponible : état non envoyé.");
    return 0;
  }
  const res = await postStatus({ fetchImpl, base, token: agentToken, payload, redact });
  if (res.ok) out(`Dashboard : ${res.message} (${pullRequests.length} PR).`);
  else err(`Dashboard : ${res.message}.`);
  return 0;
}

// N'exécute main() que lancé en ligne de commande (pas à l'import par les tests).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`Erreur inattendue : ${e?.message ?? e}`);
      process.exitCode = 1;
    },
  );
}

