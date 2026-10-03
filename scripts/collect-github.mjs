#!/usr/bin/env node
/**
 * Relevé GitHub → Mission Control.
 *
 *   1. GET  {DASHBOARD_URL}/api/ingest/repos  → les dépôts à relever ({"repos":["owner/name", …]})
 *   2. relève chaque dépôt avec la CLI `gh` (aucun jeton GitHub ici : c'est celui de `gh` qui sert)
 *   3. POST {DASHBOARD_URL}/api/ingest/repos  → un seul rapport
 *
 * Variables d'environnement :
 *   DASHBOARD_URL  adresse du dashboard (défaut http://127.0.0.1:3200)
 *   INGEST_TOKEN   jeton du webhook (obligatoire, jamais affiché)
 *   GH_CMD         commande gh (défaut « gh » ; ex. « docker exec openclaw-openclaw-gateway-1 gh »)
 *
 * Options : --dry-run (affiche le rapport sans l'envoyer) · --repo owner/name (un seul dépôt)
 * Code de sortie : 0 = ok ; 1 = dashboard injoignable, tous les dépôts en échec ou envoi refusé ; 2 = mauvais usage.
 *
 * Node >= 20, aucune dépendance. Appels sans shell (execFile).
 */
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_URL = "http://127.0.0.1:3200";
const GH_TIMEOUT_MS = 60_000;
const HTTP_TIMEOUT_MS = 30_000;
const MAX_REPOS_PER_POST = 100; // limite du schéma côté dashboard
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// ───────────────────────── logique pure ─────────────────────────

/** « docker exec foo gh » → ["docker","exec","foo","gh"] (espaces ; guillemets simples/doubles acceptés). */
export function splitCommand(cmd) {
  const out = [];
  let cur = "";
  let quote = null;
  let started = false;
  for (const ch of String(cmd ?? "")) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || cur) out.push(cur);
      cur = "";
      started = false;
    } else {
      cur += ch;
    }
  }
  if (started || cur) out.push(cur);
  return out;
}

/**
 * Dernier run de CI (API « workflow runs ») → { status, url } à envoyer, ou `undefined` = ne rien envoyer
 * (run annulé / ignoré / neutre / en attente d'action : l'état précédent reste valable).
 * Pas de run du tout → NONE.
 */
export function mapCi(run) {
  if (!run) return { status: "NONE" };
  const url = typeof run.html_url === "string" && /^https?:\/\//i.test(run.html_url) ? run.html_url : null;
  if (run.status !== "completed") return { status: "PENDING", url }; // queued, in_progress, waiting, requested, pending…
  switch (run.conclusion) {
    case "success":
      return { status: "SUCCESS", url };
    case "failure":
    case "timed_out":
    case "startup_failure":
      return { status: "FAILURE", url };
    default:
      return undefined; // cancelled, skipped, neutral, action_required, stale…
  }
}

/** Commit GitHub (GET /repos/{o}/{r}/commits) → lastCommit du rapport, ou null si inexploitable. */
export function mapCommit(raw) {
  if (!raw || typeof raw.sha !== "string" || !raw.sha) return null;
  const c = raw.commit ?? {};
  const date = new Date(c.committer?.date ?? c.author?.date ?? "");
  if (Number.isNaN(date.getTime())) return null;
  const title = String(c.message ?? "").split(/\r?\n/)[0].trim().slice(0, 300);
  return {
    sha: raw.sha.slice(0, 7),
    message: title || "(sans message)",
    author: c.author?.name ?? raw.author?.login ?? null,
    date: date.toISOString(),
  };
}

/** Somme des entiers renvoyés par `--jq length` (un par page de la pagination). */
export function sumCounts(stdout) {
  return String(stdout ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .reduce((n, tok) => n + (Number.isFinite(Number(tok)) ? Number(tok) : 0), 0);
}

/** Sortie JSON-lignes de la requête des commits récents : { n, c } par page (n = taille de la page, c = 1er commit). */
export function parseRecentPages(stdout) {
  let commits7d = 0;
  let first = null;
  for (const line of String(stdout ?? "").split("\n")) {
    if (!line.trim()) continue;
    const page = JSON.parse(line);
    commits7d += Number(page.n) || 0;
    if (first === null && page.c) first = page.c; // la 1re page contient le commit le plus récent
  }
  return { commits7d, first };
}

/** Assemble l'entrée du rapport. `ci` : valeur de mapCi() ; `undefined` → champ omis (inchangé). */
export function buildRepoReport({ fullName, defaultBranch, lastCommit, commits7d, openPrs, ci, claudeSessions }) {
  const report = { fullName, defaultBranch, lastCommit, commits7d, openPrs };
  if (claudeSessions?.length) report.claudeSessions = claudeSessions;
  if (ci !== undefined) report.ci = ci.url ? { status: ci.status, url: ci.url } : { status: ci.status };
  return report;
}

// ── Sessions claude.ai/code ──
// Une session web finit toujours sur une branche `claude/…` et une PR dont le corps porte un lien « claude.ai/code/session_… ».
// (Miroir de src/lib/claude-session-state.ts.) Les branches du relais du VPS (`claude/issue-N`) sont suivies comme des runs.
const SESSION_URL_RE = /https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/;
const CLOUD_WINDOW_MS = 14 * 24 * 3600 * 1000;
export const isRelayBranch = (branch) => /^claude\/issue-\d+$/.test(branch);

/**
 * PR (API « pulls ») + branches `claude/*` (nom + date du dernier commit) → sessions à rapporter, plus récentes d'abord.
 * Une PR compte si elle porte un lien de session ou vient d'une branche `claude/*` ; une branche sans PR compte si elle a bougé
 * dans les 14 derniers jours. Au plus 60 entrées (limite du schéma côté dashboard).
 */
export function mapClaudeSessions({ prs = [], branches = [], now = Date.now() }) {
  const out = new Map();
  const fresh = (iso) => {
    const t = Date.parse(iso ?? "");
    return Number.isFinite(t) && now - t < CLOUD_WINDOW_MS;
  };
  const httpUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);
  for (const pr of prs) {
    const ref = pr?.head?.ref;
    if (typeof ref !== "string" || !ref || isRelayBranch(ref) || !fresh(pr.updated_at)) continue;
    const sessionUrl = SESSION_URL_RE.exec(String(pr.body ?? ""))?.[0] ?? null;
    if (!sessionUrl && !ref.startsWith("claude/")) continue;
    if (out.has(ref)) continue; // la liste est triée : la plus récente d'abord
    out.set(ref, {
      branch: ref,
      title: String(pr.title ?? ref).trim().slice(0, 300) || ref,
      prNumber: Number.isInteger(pr.number) ? pr.number : null,
      prState: pr.merged_at ? "MERGED" : pr.state === "open" ? "OPEN" : "CLOSED",
      prUrl: httpUrl(pr.html_url),
      sessionUrl,
      updatedAt: new Date(pr.updated_at).toISOString(),
    });
  }
  for (const b of branches) {
    const name = b?.name;
    if (typeof name !== "string" || !name.startsWith("claude/") || isRelayBranch(name) || out.has(name) || !fresh(b.committedDate)) continue;
    out.set(name, { branch: name, title: name, prNumber: null, prState: null, prUrl: null, sessionUrl: null, updatedAt: new Date(b.committedDate).toISOString() });
  }
  return [...out.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 60);
}

/** Le dépôt est vide (GitHub répond 409 « Git Repository is empty »). */
export function isEmptyRepoError(message) {
  return /HTTP 409|repository is empty/i.test(String(message ?? ""));
}

/** Arguments de la ligne de commande → { dryRun, repo } ou { error }. */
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

// ───────────────────────── entrées / sorties ─────────────────────────

/** Exécute la commande gh (sans shell). Rejette avec une Error dont le message est une ligne lisible. */
function runCmd(cmdParts, args) {
  const [exe, ...pre] = cmdParts;
  return new Promise((resolveP, reject) => {
    execFile(exe, [...pre, ...args], { timeout: GH_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolveP(String(stdout));
      let why;
      if (err.code === "ENOENT") why = `commande introuvable : ${exe}`;
      else if (err.killed || err.signal) why = `délai dépassé (${GH_TIMEOUT_MS / 1000} s)`;
      else why = String(stderr || err.message || "erreur").trim().split("\n").filter(Boolean).slice(-1)[0] ?? "erreur";
      reject(new Error(why.slice(0, 300)));
    });
  });
}

/** Relève un dépôt (4 appels gh en général). Lève une Error si le dépôt est inaccessible. */
export async function collectRepo(fullName, gh) {
  const api = (path, ...extra) => gh(["api", ...extra, path]);
  const repo = JSON.parse(await api(`repos/${fullName}`));
  const defaultBranch = repo.default_branch ?? null;
  if (!defaultBranch) throw new Error("branche par défaut introuvable");
  const branch = encodeURIComponent(defaultBranch);

  // Commits des 7 derniers jours (pagination complète = compte exact) ; la 1re page donne aussi le dernier commit.
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  let commits7d = 0;
  let lastRaw = null;
  let empty = false;
  try {
    const out = await api(`repos/${fullName}/commits?sha=${branch}&since=${since}&per_page=100`, "--paginate", "--jq", "{n: length, c: .[0]}");
    ({ commits7d, first: lastRaw } = parseRecentPages(out));
  } catch (e) {
    if (!isEmptyRepoError(e.message)) throw e;
    empty = true;
  }
  if (!empty && !lastRaw) {
    // Rien depuis 7 jours : le dernier commit est plus ancien.
    const list = JSON.parse(await api(`repos/${fullName}/commits?sha=${branch}&per_page=1`));
    lastRaw = list[0] ?? null;
  }

  const openPrs = sumCounts(await api(`repos/${fullName}/pulls?state=open&per_page=100`, "--paginate", "--jq", "length"));

  // La CI est un plus : si l'API Actions n'est pas lisible, on n'envoie pas `ci` (état inchangé) plutôt que d'abandonner le dépôt.
  let ci;
  try {
    const runs = JSON.parse(await api(`repos/${fullName}/actions/runs?branch=${branch}&per_page=1&exclude_pull_requests=true`));
    ci = mapCi((runs.workflow_runs ?? [])[0]);
  } catch {
    ci = undefined;
  }

  // Sessions claude.ai/code : un plus, comme la CI (si l'API ne répond pas, on n'envoie rien plutôt que d'abandonner le dépôt).
  let claudeSessions;
  try {
    claudeSessions = await collectClaudeSessions(fullName, gh);
  } catch {
    claudeSessions = undefined;
  }

  return buildRepoReport({ fullName, defaultBranch, lastCommit: mapCommit(lastRaw), commits7d, openPrs, ci, claudeSessions });
}

/** PR récentes + branches `claude/*` d'un dépôt (3 appels gh au plus). */
export async function collectClaudeSessions(fullName, gh) {
  const [owner, name] = fullName.split("/");
  const prs = JSON.parse(await gh(["api", `repos/${fullName}/pulls?state=all&sort=updated&direction=desc&per_page=30`]));
  let branches = [];
  try {
    const query = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){refs(refPrefix:\"refs/heads/claude/\",first:50){nodes{name target{... on Commit{committedDate}}}}}}";
    const data = JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`]));
    branches = (data?.data?.repository?.refs?.nodes ?? []).map((n) => ({ name: `claude/${n.name}`, committedDate: n.target?.committedDate }));
  } catch {
    /* les branches seules sont un plus : les PR suffisent à voir l'essentiel */
  }
  return mapClaudeSessions({ prs: Array.isArray(prs) ? prs : [], branches });
}

async function dashboardFetch(base, token, method, body) {
  let res;
  try {
    res = await fetch(`${base}/api/ingest/repos`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`dashboard injoignable (${base}) : ${e?.cause?.code ?? e?.message ?? e}`);
  }
  if (res.status === 401) throw new Error("jeton refusé par le dashboard (401) : vérifie INGEST_TOKEN");
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`dashboard : HTTP ${res.status} ${detail}`.trim());
  }
  return res.json();
}

/** Point d'entrée testable : renvoie le code de sortie. */
export async function main({ argv = process.argv.slice(2), env = process.env, log = console.log, logError = console.error } = {}) {
  const opts = parseArgs(argv);
  if (opts.error) {
    logError(opts.error);
    return 2;
  }
  const token = (env.INGEST_TOKEN ?? "").trim();
  const base = (env.DASHBOARD_URL || DEFAULT_URL).replace(/\/+$/, "");
  const needsDashboard = !(opts.dryRun && opts.repo);
  if (!token && needsDashboard) {
    logError("INGEST_TOKEN manquant : définis la variable d'environnement INGEST_TOKEN (jeton du webhook du dashboard).");
    return 2;
  }
  const redact = (s) => (token ? String(s).split(token).join("***") : String(s));
  const cmdParts = splitCommand(env.GH_CMD || "gh");
  if (cmdParts.length === 0) {
    logError("GH_CMD est vide.");
    return 2;
  }
  const gh = (args) => runCmd(cmdParts, args);

  // 1. Dépôts à relever
  let names;
  if (opts.repo) names = [opts.repo];
  else {
    try {
      const data = await dashboardFetch(base, token, "GET");
      names = Array.isArray(data?.repos) ? data.repos.filter((n) => typeof n === "string") : [];
    } catch (e) {
      logError(redact(e.message));
      return 1;
    }
  }
  if (names.length === 0) {
    log("Aucun dépôt à relever.");
    return 0;
  }

  // 2. Relevé (un dépôt en échec n'arrête pas les autres)
  const reports = [];
  let skipped = 0;
  for (const name of names) {
    if (!REPO_RE.test(name)) {
      skipped++;
      log(`${name} : ignoré (nom invalide)`);
      continue;
    }
    try {
      const r = await collectRepo(name, gh);
      reports.push(r);
      const sha = r.lastCommit ? r.lastCommit.sha : "aucun commit";
      log(`${name} : ok (${r.defaultBranch}, ${sha}, ${r.commits7d} commits/7 j, ${r.openPrs} PR, CI ${r.ci ? r.ci.status : "inchangée"}, ${r.claudeSessions?.length ?? 0} session(s) Claude)`);
    } catch (e) {
      skipped++;
      log(`${name} : ignoré (${redact(e.message)})`);
    }
  }
  if (reports.length === 0) {
    logError(`Bilan : aucun dépôt relevé (${skipped} en échec).`);
    return 1;
  }

  // 3. Envoi
  if (opts.dryRun) {
    log(JSON.stringify({ repos: reports }, null, 2));
    log(`Bilan (dry-run) : ${reports.length} relevé(s), ${skipped} ignoré(s) ; rien envoyé.`);
    return 0;
  }
  let updated = 0;
  const unmatched = [];
  try {
    for (let i = 0; i < reports.length; i += MAX_REPOS_PER_POST) {
      const res = await dashboardFetch(base, token, "POST", { repos: reports.slice(i, i + MAX_REPOS_PER_POST) });
      updated += Number(res?.updated) || 0;
      if (Array.isArray(res?.unmatched)) unmatched.push(...res.unmatched);
    }
  } catch (e) {
    logError(redact(e.message));
    return 1;
  }
  log(`Bilan : ${reports.length} relevé(s), ${skipped} ignoré(s) ; dashboard : ${updated} mis à jour, unmatched : ${unmatched.length ? unmatched.join(", ") : "aucun"}.`);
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
