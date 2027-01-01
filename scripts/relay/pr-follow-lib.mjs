/**
 * Suivi des PR ouvertes par Claude : logique pure (résumé de la CI et des avis, statut dérivé, décision de relance
 * de correction, corps envoyé au dashboard). Aucune entrée/sortie, aucune dépendance.
 */

/** Nombre maximal de tentatives de correction de CI par PR. */
export const MAX_FIX_ATTEMPTS = 2;

/** Champs demandés à `gh pr list --json`. */
export const PR_JSON_FIELDS =
  "number,url,title,headRefName,baseRefName,headRefOid,state,isDraft,mergedAt,closedAt,createdAt,updatedAt,mergeable,mergeStateStatus,reviewDecision,reviews,comments,statusCheckRollup,isCrossRepository,author";

const FAILED_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"]);
const httpUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);
const up = (v) => String(v ?? "").toUpperCase();

/** `statusCheckRollup` → synthèse de la CI. SKIPPED / NEUTRAL / CANCELLED ne comptent pas. */
export function summarizeChecks(rollup) {
  let passed = 0;
  let pending = 0;
  const failedChecks = [];
  for (const c of Array.isArray(rollup) ? rollup : []) {
    if (!c || typeof c !== "object") continue;
    const isStatusContext = c.__typename === "StatusContext" || (c.__typename === undefined && ("context" in c || ("state" in c && !("status" in c))));
    if (isStatusContext) {
      const s = up(c.state);
      if (s === "SUCCESS") passed++;
      else if (s === "FAILURE" || s === "ERROR") failedChecks.push({ name: String(c.context ?? c.name ?? "contrôle"), url: httpUrl(c.targetUrl) });
      else if (s === "PENDING" || s === "EXPECTED") pending++;
    } else if (up(c.status) !== "COMPLETED") {
      pending++;
    } else {
      const k = up(c.conclusion);
      if (k === "SUCCESS") passed++;
      else if (FAILED_CONCLUSIONS.has(k)) failedChecks.push({ name: String(c.name ?? "contrôle"), url: httpUrl(c.detailsUrl) });
      // SKIPPED, NEUTRAL, CANCELLED, STALE… : ignorés
    }
  }
  const failed = failedChecks.length;
  const state = failed > 0 ? "FAILURE" : pending > 0 ? "PENDING" : passed > 0 ? "SUCCESS" : "NONE";
  return { state, total: passed + failed + pending, passed, failed, pending, failedChecks };
}

/**
 * Avis de relecture : on garde le dernier avis « décisif » (APPROVED, CHANGES_REQUESTED, DISMISSED) de chaque auteur ;
 * COMMENTED et PENDING ne comptent ni pour ni contre. CHANGES_REQUESTED prime.
 */
export function summarizeReviews(reviews, reviewDecision) {
  const byAuthor = new Map();
  for (const r of Array.isArray(reviews) ? reviews : []) {
    const state = up(r?.state);
    if (!["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(state)) continue;
    const author = r?.author?.login ?? (typeof r?.author === "string" ? r.author : "inconnu");
    const at = r?.submittedAt ?? null;
    const prev = byAuthor.get(author);
    if (!prev || String(at ?? "") >= String(prev.submittedAt ?? "")) byAuthor.set(author, { author, state, submittedAt: at });
  }
  const latest = [...byAuthor.values()].filter((r) => r.state !== "DISMISSED").sort((a, b) => String(a.submittedAt ?? "").localeCompare(String(b.submittedAt ?? "")));
  const approvals = latest.filter((r) => r.state === "APPROVED").length;
  const changesRequested = latest.filter((r) => r.state === "CHANGES_REQUESTED").length;
  let decision = "NONE";
  if (changesRequested > 0) decision = "CHANGES_REQUESTED";
  else if (approvals > 0) decision = "APPROVED";
  else if (["CHANGES_REQUESTED", "APPROVED", "REVIEW_REQUIRED"].includes(up(reviewDecision))) decision = up(reviewDecision);
  return { decision, count: latest.length, approvals, changesRequested, latest };
}

/** Commentaires : seulement leur nombre et la date du dernier (jamais le texte : donnée non fiable). */
export function summarizeComments(comments) {
  const list = Array.isArray(comments) ? comments : [];
  let lastAt = null;
  for (const c of list) {
    const at = c?.createdAt ?? null;
    if (at && (!lastAt || at > lastAt)) lastAt = at;
  }
  return { count: list.length, lastAt };
}

/** « …/actions/runs/123/job/456 » → « 123 », sinon null. */
export function failedRunId(detailsUrl) {
  const m = /\/actions\/runs\/(\d+)/.exec(String(detailsUrl ?? ""));
  return m ? m[1] : null;
}

/** Statut synthétique d'une PR normalisée (par ordre de priorité). */
export function derivedStatus(pr) {
  if (pr.state === "MERGED") return "MERGED";
  if (pr.state === "CLOSED") return "CLOSED";
  const ci = pr.ci?.state ?? "NONE";
  if (ci === "FAILURE" && pr.fix?.state === "EXHAUSTED") return "FAILED";
  if (ci === "FAILURE") return "CI_FAILING";
  if (ci === "PENDING") return "CI_PENDING";
  if (pr.hasConflicts) return "CONFLICT";
  if (pr.reviews?.decision === "CHANGES_REQUESTED") return "CHANGES_REQUESTED";
  if (ci === "SUCCESS" && !pr.draft) return "READY_TO_MERGE";
  return "OPEN";
}

/**
 * Une entrée de `gh pr list --json` → objet du contrat. null si la branche ne commence pas par « claude/ » ou si la
 * PR vient d'un fork. `tracked` : fiche locale (runId, issueNumber, fix).
 */
export function normalizePr({ raw, repo, tracked = null, maxAttempts = MAX_FIX_ATTEMPTS }) {
  const branch = raw?.headRefName;
  if (typeof branch !== "string" || !branch.startsWith("claude/")) return null;
  if (raw.isCrossRepository) return null;
  const mergeable = up(raw.mergeable) || "UNKNOWN";
  const mergeStateStatus = up(raw.mergeStateStatus) || "UNKNOWN";
  const fromBranch = /^claude\/issue-(\d+)(?:$|[^0-9])/.exec(branch);
  const tf = tracked?.fix ?? {};
  const pr = {
    repo,
    number: raw.number,
    url: raw.url,
    title: String(raw.title ?? ""),
    branch,
    baseBranch: raw.baseRefName ?? null,
    headSha: raw.headRefOid ?? null,
    state: up(raw.state) || "OPEN",
    draft: Boolean(raw.isDraft),
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? null,
    mergedAt: raw.mergedAt || null,
    closedAt: raw.closedAt || null,
    ci: summarizeChecks(raw.statusCheckRollup),
    mergeable,
    mergeStateStatus,
    hasConflicts: mergeable === "CONFLICTING" || mergeStateStatus === "DIRTY",
    reviews: summarizeReviews(raw.reviews, raw.reviewDecision),
    comments: summarizeComments(raw.comments),
    fix: {
      attempts: Number.isInteger(tf.attempts) ? tf.attempts : 0,
      maxAttempts,
      state: tf.state ?? "NONE",
      lastAttemptAt: tf.lastAttemptAt ?? null,
      lastError: tf.lastError ?? null,
    },
    runId: tracked?.runId ?? null,
    issueNumber: tracked?.issueNumber ?? (fromBranch ? Number(fromBranch[1]) : null),
  };
  pr.status = derivedStatus(pr);
  return pr;
}

/**
 * Faut-il demander une correction de la CI ?
 * `fix` : { attempts, state, forSha } (défaut : pr.fix). La relance est bornée : jamais plus de `maxAttempts` demandes,
 * jamais deux pour le même commit. maxAttempts <= 0 : fonction désactivée.
 * Retourne { action: "none" | "enqueue" | "exhausted" | "wait", reason }.
 */
export function decideFix({ pr, maxAttempts = MAX_FIX_ATTEMPTS, fix }) {
  const f = fix ?? pr.fix ?? {};
  const attempts = Number(f.attempts) || 0;
  if (!(maxAttempts > 0)) return { action: "none", reason: "correction automatique désactivée" };
  if (pr.state !== "OPEN") return { action: "none", reason: "PR non ouverte" };
  if (pr.draft) return { action: "none", reason: "PR brouillon" };
  if (pr.ci?.state !== "FAILURE") return { action: "none", reason: "CI non rouge" };
  if (f.state === "QUEUED" || f.state === "RUNNING") return { action: "wait", reason: "correction en cours" };
  if ((pr.ci.pending ?? 0) > 0) return { action: "wait", reason: "des contrôles sont encore en cours" };
  if (f.state === "SUCCEEDED" && f.forSha && f.forSha === pr.headSha) return { action: "wait", reason: "correction poussée, en attente du nouveau commit et de sa CI" };
  if (attempts >= maxAttempts) return { action: "exhausted", reason: `${attempts}/${maxAttempts} tentatives utilisées, CI toujours rouge` };
  if (f.forSha && f.forSha === pr.headSha && f.state !== "FAILED") return { action: "none", reason: "ce commit a déjà été traité" };
  return { action: "enqueue", reason: `CI rouge, tentative ${attempts + 1}/${maxAttempts}` };
}

/** Marge ajoutée à la durée maximale d'une correction avant de la déclarer périmée. */
export const FIX_STALE_MARGIN_MS = 10 * 60_000;

/**
 * Une demande de correction « en cours » (QUEUED / RUNNING) est périmée si la dernière tentative date de plus de
 * `maxMs` + 10 min (le relais ne l'a jamais prise ou n'a jamais répondu). Date absente ou illisible : non périmée.
 */
export function isFixStale(fix, { now = Date.now(), maxMs }) {
  if (!fix || (fix.state !== "QUEUED" && fix.state !== "RUNNING")) return false;
  const t = Date.parse(fix.lastAttemptAt ?? "");
  if (!Number.isFinite(t)) return false;
  const n = typeof now === "function" ? now() : now;
  return n - t > maxMs + FIX_STALE_MARGIN_MS;
}

const INTEGRATION_VERDICTS = new Set(["READY_TO_MERGE", "NEEDS_FIX", "FAILED"]);
const MAX_INTEGRATION_NOTES = 10;
const MAX_NOTE_CHARS = 300;

/**
 * Fiches d'intégration (listIntegrations) → entrées `integrations` du contrat. Ne garde qu'une fiche FRAÎCHE : verdict valide
 * et chaque PR de `heads` encore présente dans `pullRequests` (même dépôt, même numéro), ouverte, avec le même sha de tête
 * (sinon le lot a changé et l'intégration sera refaite). Une fiche malformée est ignorée sans lever. Tri par dépôt.
 * Clés exactes : repo, branch, verdict, previewUrl? (omise si absente), notes? (omises si vides), pullRequests? et
 * heads? (omises si vides ; `heads` : commit de tête testé de chaque PR de `pullRequests`, sans quoi le verdict ne prouve rien).
 */
export function selectIntegrations(entries, pullRequests) {
  const prs = new Map();
  for (const p of Array.isArray(pullRequests) ? pullRequests : []) if (p && typeof p.repo === "string") prs.set(`${p.repo}#${p.number}`, p);
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    try {
      if (!e || typeof e !== "object" || typeof e.repo !== "string" || !e.repo) continue;
      if (typeof e.integrationBranch !== "string" || !e.integrationBranch) continue;
      if (!INTEGRATION_VERDICTS.has(e.verdict)) continue;
      if (!e.heads || typeof e.heads !== "object" || Array.isArray(e.heads)) continue;
      const heads = Object.entries(e.heads);
      if (heads.length === 0) continue;
      const fresh = heads.every(([n, sha]) => {
        const p = prs.get(`${e.repo}#${Number(n)}`);
        return typeof sha === "string" && sha !== "" && p && p.state === "OPEN" && p.headSha === sha;
      });
      if (!fresh) continue;
      const entry = { repo: e.repo, branch: e.integrationBranch, verdict: e.verdict };
      if (typeof e.previewUrl === "string" && e.previewUrl) entry.previewUrl = e.previewUrl;
      const notes = (Array.isArray(e.notes) ? e.notes : [])
        .filter((t) => typeof t === "string" && t.trim())
        .slice(0, MAX_INTEGRATION_NOTES)
        .map((t) => (t.length > MAX_NOTE_CHARS ? t.slice(0, MAX_NOTE_CHARS) : t));
      if (notes.length) entry.notes = notes;
      const numbers = (Array.isArray(e.pullRequests) ? e.pullRequests : []).filter((n) => Number.isInteger(n) && n > 0);
      if (numbers.length) entry.pullRequests = numbers;
      const tested = numbers.filter((n) => typeof e.heads[n] === "string").map((n) => [String(n), e.heads[n]]);
      if (tested.length) entry.heads = Object.fromEntries(tested);
      out.push(entry);
    } catch {
      /* fiche illisible : ignorée */
    }
  }
  return out.sort((a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : 0));
}

/** Corps JSON envoyé au dashboard. `now` : nombre, Date ou chaîne ISO. `integrations` : voir selectIntegrations. */
export function buildStatusPayload({ pullRequests, integrations = [], now = Date.now(), version = 1 }) {
  return { version, generatedAt: new Date(typeof now === "function" ? now() : now).toISOString(), source: "relay-pr-follow", pullRequests, integrations };
}
