import { SITE_REPORTS_DIR, type PullRequestLive } from "../autopilote/types";
import { maskSecrets } from "./masque";
import { addMissingHtmlLanguage } from "../operations/metadata-static";

/**
 * Client GitHub du dashboard (lecture d'une pull request, fermeture, commentaire). Le dashboard n'avait aucun accès GitHub : ce module
 * est le seul. Jeton par défaut lu dans `GITHUB_TOKEN` (à défaut `GH_TOKEN`) ; il doit être limité aux dépôts des sites (fine-grained,
 * « Pull requests : lecture et écriture » seulement). Sans jeton, les fonctions le disent (`GithubIndisponible`) au lieu d'échouer
 * obscurément : l'appelant journalise et continue.
 *
 * Les fonctions d'écriture de l'autopilote (fusion, retour arrière, rapport) ne sont appelées qu'avec le jeton de fusion
 * (`GITHUB_MERGE_TOKEN`, passé par `deps.token` : voir `createGithubPort`), jamais avec `GITHUB_TOKEN`. Jamais de suppression de branche,
 * jamais de poussée sur la branche par défaut : seules des branches `claude/…` sont créées.
 */

const API = "https://api.github.com";
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const TIMEOUT_MS = 15_000;

/** Pas de jeton GitHub côté serveur, ou GitHub injoignable : rien n'a été fait. */
export class GithubIndisponible extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GithubIndisponible";
  }
}

export interface GithubPullRequest {
  number: number;
  state: "OPEN" | "CLOSED" | "MERGED";
  /** Branche de tête (headRefName). */
  headRef: string;
  baseRef: string;
  /** `proprietaire/depot` de la branche de tête (différent du dépôt de base pour un fork). */
  headRepo: string | null;
  url: string;
}

export interface GithubDeps {
  fetch?: typeof fetch;
  /** Jeton de remplacement (tests, ou jeton de fusion de l'autopilote) ; sinon l'environnement (`GITHUB_TOKEN`). `null` = aucun jeton. */
  token?: string | null;
  /** Nom de la variable du jeton, pour le message « jeton absent » (défaut : GITHUB_TOKEN). */
  tokenName?: string;
}

/** Jeton GitHub du serveur, ou null. */
export function githubToken(env: NodeJS.ProcessEnv = process.env): string | null {
  const t = (env.GITHUB_TOKEN ?? env.GH_TOKEN ?? "").trim();
  return t === "" ? null : t;
}

/** Le jeton n'est envoyé qu'à `https://api.github.com/` : toute autre adresse est refusée avant l'envoi. */
export function assertGithubApiUrl(url: string): void {
  if (!url.startsWith(`${API}/`)) throw new GithubIndisponible("Adresse refusée : le jeton GitHub n'est envoyé qu'à api.github.com.");
}

async function call(path: string, init: { method: string; body?: unknown }, deps: GithubDeps): Promise<{ status: number; json: unknown }> {
  const token = deps.token === undefined ? githubToken() : deps.token;
  if (!token) throw new GithubIndisponible(`Aucun jeton GitHub (${deps.tokenName ?? "GITHUB_TOKEN"}) n'est configuré côté serveur.`);
  const doFetch = deps.fetch ?? fetch;
  const url = path.startsWith("https://") || path.startsWith("http://") ? path : `${API}${path}`;
  assertGithubApiUrl(url);
  let res: Response;
  try {
    res = await doFetch(url, {
      // Jamais de redirection suivie : le jeton ne quitte pas api.github.com.
      redirect: "manual",
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "mission-control-superviseur",
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new GithubIndisponible(`GitHub injoignable (${maskSecrets((err as Error).message ?? "erreur réseau")}).`);
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/** Derniers workflows de la branche publiée, y compris les déploiements lancés manuellement. */
export async function listRecentBranchRuns(repo: string, branch: string, deps: GithubDeps = {}): Promise<{
  id: number; sha: string; name: string; path: string; status: string; conclusion: string | null; url: string;
}[]> {
  assertRepo(repo, 1);
  const { status, json } = await call(`/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=20`, { method: "GET" }, deps);
  if (status !== 200 || !json || typeof json !== "object") throw new GithubIndisponible("Workflows de branche illisibles.");
  const runs = (json as { workflow_runs?: unknown }).workflow_runs;
  if (!Array.isArray(runs)) throw new GithubIndisponible("Liste des workflows absente.");
  return runs.flatMap((r) => {
    if (!r || typeof r !== "object" || typeof r.id !== "number" || !/^[a-f0-9]{40}$/.test(r.head_sha)) return [];
    return [{ id: r.id, sha: r.head_sha, name: String(r.name ?? ""), path: String(r.path ?? ""),
      status: String(r.status ?? ""), conclusion: typeof r.conclusion === "string" ? r.conclusion : null,
      url: `https://github.com/${repo}/actions/runs/${r.id}` }];
  });
}

export async function comparePublishedFiles(repo: string, base: string, head: string, deps: GithubDeps = {}): Promise<string[]> {
  assertRepo(repo, 1);
  if (![base, head].every(sha => /^[a-f0-9]{40}$/.test(sha))) throw new GithubIndisponible("Comparaison Git invalide.");
  const { status, json } = await call(`/repos/${repo}/compare/${base}...${head}`, { method: "GET" }, deps);
  if (status !== 200 || !json || typeof json !== "object") throw new GithubIndisponible("Différence de déploiement indisponible.");
  const files = (json as { files?: { filename?: unknown }[] }).files;
  return Array.isArray(files) ? files.flatMap(f => typeof f.filename === "string" ? [f.filename] : []).slice(0, 300) : [];
}

export async function readDefaultSourceTree(repo: string, deps: GithubDeps): Promise<{ sha: string; paths: string[] }> {
  assertRepoOnly(repo);
  const branch = await getDefaultBranch(repo, deps);
  const ref = await call(`/repos/${repo}/git/ref/heads/${encodeSegments(branch)}`, { method: "GET" }, deps);
  const sha = str(obj(obj(ref.json)?.object)?.sha);
  if (ref.status !== 200 || !sha || !/^[a-f0-9]{40}$/.test(sha)) throw new GithubIndisponible("Version de base illisible.");
  const tree = await call(`/repos/${repo}/git/trees/${sha}?recursive=1`, { method: "GET" }, deps);
  const data = obj(tree.json);
  if (tree.status !== 200 || data?.truncated || !Array.isArray(data?.tree)) throw new GithubIndisponible("Arbre de sources incomplet.");
  return { sha, paths: data.tree.flatMap((entry) => { const e = obj(entry); return e?.type === "blob" && typeof e.path === "string" ? [e.path] : []; }) };
}

/** Bounded UTF-8 source read at an immutable commit. A missing file is distinct from an unreadable API. */
export async function readRepositoryTextAtSha(repo: string, path: string, sha: string, deps: GithubDeps = {}): Promise<string | null> {
  assertRepoOnly(repo);
  if (!/^[a-f0-9]{40}$/.test(sha) || !path || path.startsWith("/") || path.split("/").some(segment => !segment || segment === "..") || /[\\\r\n]/.test(path)) throw new GithubIndisponible("Lecture de source invalide.");
  const result = await call(`/repos/${repo}/contents/${encodeSegments(path)}?ref=${sha}`, { method: "GET" }, deps);
  if (result.status === 404) return null;
  const file = obj(result.json);
  if (result.status !== 200 || file?.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string" || typeof file.size !== "number" || file.size > 300_000) throw new GithubIndisponible("Source absente, trop volumineuse ou illisible au commit demandé.");
  return Buffer.from(file.content, "base64").toString("utf8");
}

/** Un fichier Next.js existant, source figée, branche isolée ; jamais d'écriture sur la branche publiée. */
export async function createControlledPagePullRequest(
  repo: string,
  input: { branch: string; path: string; baseSha: string; transform: (source: string) => string | null; beforeWrite: () => Promise<void>; reason: string },
  deps: GithubDeps,
): Promise<{ number: number; url: string } | null> {
  assertRepoOnly(repo);
  if (!/^claude\/seo-safe-[a-z0-9-]+$/.test(input.branch) || !/^[a-f0-9]{40}$/.test(input.baseSha) || !/^(?:src\/)?app\/(?:[a-zA-Z0-9_()-]+\/)*page\.[jt]sx$/.test(input.path) || input.path.includes("..")) return null;
  const base = await getDefaultBranch(repo, deps);
  const endpoint = `/repos/${repo}/contents/${encodeSegments(input.path)}`;
  const read = await call(`${endpoint}?ref=${input.baseSha}`, { method: "GET" }, deps);
  const file = obj(read.json);
  if (read.status !== 200 || file?.type !== "file" || typeof file.content !== "string" || typeof file.sha !== "string" || typeof file.size !== "number" || file.size > 200_000) return null;
  const source = Buffer.from(file.content, "base64").toString("utf8");
  const corrected = input.transform(source);
  if (!corrected || corrected === source || corrected.length - source.length > 1500) return null;
  await input.beforeWrite();
  const created = await call(`/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${input.branch}`, sha: input.baseSha } }, deps);
  if (![201, 422].includes(created.status)) throw new GithubIndisponible("Branche de correction refusée.");
  if (created.status === 422) {
    const ref = await call(`/repos/${repo}/git/ref/heads/${encodeSegments(input.branch)}`, { method: "GET" }, deps);
    const sha = str(obj(obj(ref.json)?.object)?.sha);
    if (!sha) throw new GithubIndisponible("Branche de correction illisible.");
    if (sha !== input.baseSha) {
      const comparison = await call(`/repos/${repo}/compare/${input.baseSha}...${sha}`, { method: "GET" }, deps);
      const files = obj(comparison.json)?.files;
      if (comparison.status !== 200 || !Array.isArray(files) || files.length !== 1 || obj(files[0])?.filename !== input.path) throw new GithubIndisponible("Branche modifiée hors de cette correction.");
    }
  }
  const current = await call(`${endpoint}?ref=${encodeURIComponent(input.branch)}`, { method: "GET" }, deps);
  const target = obj(current.json);
  const encoded = Buffer.from(corrected).toString("base64");
  if (current.status !== 200 || typeof target?.content !== "string" || (target.content.replace(/\s/g, "") !== encoded && target.sha !== file.sha)) throw new GithubIndisponible("Le fichier a changé depuis la préparation.");
  await input.beforeWrite();
  if (target.content.replace(/\s/g, "") !== encoded) {
    const saved = await call(endpoint, { method: "PUT", body: { branch: input.branch, sha: target.sha, content: encoded, message: `seo: ${input.reason}` } }, deps);
    if (![200, 201].includes(saved.status)) throw new GithubIndisponible("Enregistrement de la correction refusé.");
  }
  const existing = (await findOpenPullRequestsByHeadPrefix(repo, input.branch, deps)).find((p) => p.headRef === input.branch);
  if (existing) return { number: existing.number, url: existing.url };
  await input.beforeWrite();
  const opened = await call(`/repos/${repo}/pulls`, { method: "POST", body: { base, head: input.branch, title: `SEO : ${input.reason}`, body: `Transformation déterministe limitée à ${input.path}, depuis ${input.baseSha}. ${input.reason}. CI, revue indépendante du SHA exact et contrôle après déploiement requis. Retour arrière par la PR de revert du circuit habituel.` } }, deps);
  const pr = obj(opened.json);
  if (opened.status !== 201 || typeof pr?.number !== "number") throw new GithubIndisponible("Ouverture de la proposition refusée.");
  return { number: pr.number, url: `https://github.com/${repo}/pull/${pr.number}` };
}

/** PR déterministe sur un HTML existant. Le fichier et la branche sont vérifiés avant toute écriture. */
export async function createHtmlLanguagePullRequest(
  repo: string,
  input: { branch: string; paths: string[]; language: string; beforeWrite?: () => Promise<void> },
  deps: GithubDeps,
): Promise<{ number: number; url: string } | null> {
  assertRepoOnly(repo);
  if (!/^claude\/seo-lang-[a-z0-9-]+$/.test(input.branch)) throw new GithubIndisponible("Branche de correction invalide.");
  const branch = await getDefaultBranch(repo, deps);
  const ref = await call(`/repos/${repo}/git/ref/heads/${encodeSegments(branch)}`, { method: "GET" }, deps);
  const baseSha = str(obj(obj(ref.json)?.object)?.sha);
  if (ref.status !== 200 || !baseSha) throw new GithubIndisponible("Version de base illisible.");
  for (const path of input.paths.slice(0, 3)) {
    if (!/^(?:public\/)?(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.html$/.test(path)) continue;
    const endpoint = `/repos/${repo}/contents/${encodeSegments(path)}`;
    const source = await call(`${endpoint}?ref=${baseSha}`, { method: "GET" }, deps);
    if (source.status === 404) continue;
    const file = obj(source.json);
    if (source.status !== 200 || !file || file.type !== "file" || typeof file.size !== "number" || file.size > 200_000 || typeof file.content !== "string") return null;
    const content = addMissingHtmlLanguage(Buffer.from(file.content, "base64").toString("utf8"), input.language);
    if (!content) return null;
    await input.beforeWrite?.();
    const created = await call(`/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${input.branch}`, sha: baseSha } }, deps);
    if (created.status !== 201 && created.status !== 422) throw new GithubIndisponible("Branche de correction refusée.");
    if (created.status === 422) {
      const branchRef = await call(`/repos/${repo}/git/ref/heads/${encodeSegments(input.branch)}`, { method: "GET" }, deps);
      const branchSha = str(obj(obj(branchRef.json)?.object)?.sha);
      if (!branchSha) throw new GithubIndisponible("Branche existante illisible.");
      if (branchSha !== baseSha) {
        const comparison = await call(`/repos/${repo}/compare/${baseSha}...${branchSha}`, { method: "GET" }, deps);
        const changed = obj(comparison.json)?.files;
        if (comparison.status !== 200 || !Array.isArray(changed) || changed.length !== 1 || obj(changed[0])?.filename !== path) {
          throw new GithubIndisponible("La branche existante contient des modifications étrangères à cette correction.");
        }
      }
    }
    const current = await call(`${endpoint}?ref=${encodeURIComponent(input.branch)}`, { method: "GET" }, deps);
    const target = obj(current.json);
    const encoded = Buffer.from(content).toString("base64");
    if (typeof target?.content !== "string" || (target.content.replace(/\s/g, "") !== encoded && target.sha !== file.sha)) throw new GithubIndisponible("Le fichier a changé depuis la préparation.");
    if (target.content.replace(/\s/g, "") !== encoded) {
      await input.beforeWrite?.();
      const saved = await call(endpoint, { method: "PUT", body: { message: "seo: déclarer la langue du document HTML", branch: input.branch, sha: target.sha, content: encoded } }, deps);
      if (![200, 201].includes(saved.status)) throw new GithubIndisponible("Correction du fichier refusée.");
    }
    const open = await findOpenPullRequestsByHeadPrefix(repo, input.branch, deps);
    const existing = open.find(pr => pr.headRef === input.branch);
    if (existing) return { number: existing.number, url: existing.url };
    await input.beforeWrite?.();
    const opened = await call(`/repos/${repo}/pulls`, { method: "POST", body: {
      base: branch, head: input.branch, title: "SEO : attribut lang du document HTML",
      body: `Ajoute uniquement la langue configurée pour le site au fichier ${path}. CI et vérification indépendante requises avant fusion.`,
    } }, deps);
    const pr = obj(opened.json);
    if (opened.status !== 201 || typeof pr?.number !== "number") throw new GithubIndisponible("Ouverture de la proposition refusée.");
    return { number: pr.number, url: `https://github.com/${repo}/pull/${pr.number}` };
  }
  return null;
}

function assertRepo(repo: string, number: number): void {
  if (!REPO_RE.test(repo)) throw new GithubIndisponible("Nom de dépôt invalide.");
  if (!Number.isInteger(number) || number <= 0) throw new GithubIndisponible("Numéro de pull request invalide.");
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Lit une pull request. `null` si elle n'existe pas (404). Lève `GithubIndisponible` sans jeton, sur erreur réseau ou réponse inattendue. */
export async function getPullRequest(repo: string, number: number, deps: GithubDeps = {}): Promise<GithubPullRequest | null> {
  assertRepo(repo, number);
  const { status, json } = await call(`/repos/${repo}/pulls/${number}`, { method: "GET" }, deps);
  if (status === 404) return null;
  if (status !== 200 || typeof json !== "object" || json === null) throw new GithubIndisponible(`GitHub a répondu HTTP ${status}.`);
  const pr = json as { number?: unknown; state?: unknown; merged?: unknown; merged_at?: unknown; html_url?: unknown; head?: { ref?: unknown; repo?: { full_name?: unknown } | null }; base?: { ref?: unknown } };
  const headRef = str(pr.head?.ref);
  if (!headRef) throw new GithubIndisponible("Réponse GitHub illisible (branche de tête absente).");
  const merged = pr.merged === true || (typeof pr.merged_at === "string" && pr.merged_at !== "");
  return {
    number,
    state: merged ? "MERGED" : pr.state === "open" ? "OPEN" : "CLOSED",
    headRef,
    baseRef: str(pr.base?.ref) ?? "",
    headRepo: str(pr.head?.repo?.full_name),
    url: str(pr.html_url) ?? `https://github.com/${repo}/pull/${number}`,
  };
}

/** Résultat d'une fermeture : `closed` = fermée sans fusion (maintenant ou avant) ; `merged` = déjà FUSIONNÉE, rien n'a été touché. */
export interface ClosePullRequestResult {
  closed: boolean;
  alreadyClosed: boolean;
  merged: boolean;
}

/** Ferme une pull request (sans la fusionner, sans supprimer sa branche), avec un commentaire facultatif. Idempotent : déjà fermée = succès ; fusionnée = jamais touchée. */
export async function closePullRequest(repo: string, number: number, opts: { comment?: string } = {}, deps: GithubDeps = {}): Promise<ClosePullRequestResult> {
  assertRepo(repo, number);
  const current = await getPullRequest(repo, number, deps);
  if (!current) throw new GithubIndisponible("Pull request introuvable sur GitHub.");
  if (current.state === "MERGED") return { closed: false, alreadyClosed: false, merged: true };
  if (current.state !== "OPEN") return { closed: true, alreadyClosed: true, merged: false };
  if (opts.comment) {
    // Le commentaire est un plus : son échec ne doit pas empêcher la fermeture.
    await call(`/repos/${repo}/issues/${number}/comments`, { method: "POST", body: { body: opts.comment.slice(0, 2000) } }, deps).catch(() => undefined);
  }
  const { status } = await call(`/repos/${repo}/pulls/${number}`, { method: "PATCH", body: { state: "closed" } }, deps);
  if (status !== 200) throw new GithubIndisponible(`GitHub a refusé la fermeture (HTTP ${status}).`);
  return { closed: true, alreadyClosed: false, merged: false };
}

/**
 * Vérifie qu'une branche est bien la branche de tête de la pull request indiquée, ouverte et non issue d'un fork.
 * Renvoie `null` si tout est conforme, sinon la raison (français, sans secret). Lève `GithubIndisponible` si GitHub ne peut pas répondre.
 */
export async function checkPullRequestBranch(repo: string, number: number, branch: string, deps: GithubDeps = {}): Promise<string | null> {
  const pr = await getPullRequest(repo, number, deps);
  if (!pr) return `La pull request n°${number} n'existe pas sur ${repo}.`;
  if (pr.state !== "OPEN") return `La pull request n°${number} n'est plus ouverte.`;
  if (pr.headRef !== branch) return `La branche « ${branch} » n'est pas celle de la pull request n°${number}.`;
  if (pr.headRepo && pr.headRepo.toLowerCase() !== repo.toLowerCase()) return `La pull request n°${number} vient d'un fork : elle n'est pas corrigée automatiquement.`;
  if (pr.baseRef && pr.headRef === pr.baseRef) return "La branche de la pull request est sa propre branche cible.";
  return null;
}

// ── Lecture « live » d'une pull request (décision de fusion) ──

const PAGE_SIZE = 100;
/** Plafond de pages lues pour les fichiers, les avis et les contrôles (GitHub plafonne de toute façon à 3000 fichiers). */
const MAX_PAGES = 30;

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function assertRepoOnly(repo: string): void {
  if (!REPO_RE.test(repo)) throw new GithubIndisponible("Nom de dépôt invalide.");
}

function assertSha(sha: string): void {
  if (!/^[0-9a-fA-F]{7,64}$/.test(sha)) throw new GithubIndisponible("Empreinte de commit invalide.");
}

/** Message d'erreur GitHub lisible (masqué, borné) ; chaîne vide s'il n'y en a pas. */
function githubMessage(json: unknown): string {
  const message = obj(json)?.message;
  return typeof message === "string" ? maskSecrets(message).slice(0, 300) : "";
}

/** Lit toutes les pages d'une liste (100 par page, `MAX_PAGES` au plus). `pick` extrait les éléments de la réponse. */
async function paginate(path: string, pick: (json: unknown) => unknown[], deps: GithubDeps): Promise<unknown[]> {
  return (await paginateWithInfo(path, pick, deps)).items;
}

/** Comme `paginate`, et dit si le plafond de pages a été atteint sur une page pleine (liste probablement incomplète). */
async function paginateWithInfo(path: string, pick: (json: unknown) => unknown[], deps: GithubDeps): Promise<{ items: unknown[]; fullLastPage: boolean }> {
  const items: unknown[] = [];
  let fullLastPage = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const sep = path.includes("?") ? "&" : "?";
    const { status, json } = await call(`${path}${sep}per_page=${PAGE_SIZE}&page=${page}`, { method: "GET" }, deps);
    if (status !== 200) throw new GithubIndisponible(`GitHub a répondu HTTP ${status}.`);
    const batch = pick(json);
    items.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    if (page === MAX_PAGES) fullLastPage = true;
  }
  return { items, fullLastPage };
}

export type ChecksSummary = PullRequestLive["checks"];

/**
 * Synthèse des contrôles d'un commit : échec (failure, timed_out, cancelled, action_required, et toute conclusion inconnue) > en cours >
 * réussite ; NONE s'il n'y a ni exécution de contrôle ni statut.
 */
export function summarizeChecks(
  checkRuns: ReadonlyArray<{ status: string | null; conclusion: string | null }>,
  statuses: ReadonlyArray<{ state: string | null }>,
): ChecksSummary {
  if (checkRuns.length === 0 && statuses.length === 0) return "NONE";
  let failure = false;
  let pending = false;
  let succeeded = false;
  for (const run of checkRuns) {
    if (run.status !== "completed") {
      pending = true;
      continue;
    }
    if (run.conclusion === "success") succeeded = true;
    else if (run.conclusion !== "neutral" && run.conclusion !== "skipped") failure = true;
  }
  for (const s of statuses) {
    if (s.state === "success") succeeded = true;
    else if (s.state === "pending") pending = true;
    else failure = true;
  }
  if (failure) return "FAILURE";
  if (pending) return "PENDING";
  // Tout est neutre ou ignoré : aucun contrôle n'a réellement réussi, pas de fusion.
  return succeeded ? "SUCCESS" : "NONE";
}

async function readChecks(repo: string, sha: string, deps: GithubDeps): Promise<ChecksSummary> {
  const runs = (await paginate(`/repos/${repo}/commits/${sha}/check-runs`, (j) => arr(obj(j)?.check_runs), deps)).map((r) => ({
    status: str(obj(r)?.status),
    conclusion: str(obj(r)?.conclusion),
  }));
  const combined = await call(`/repos/${repo}/commits/${sha}/status?per_page=${PAGE_SIZE}`, { method: "GET" }, deps);
  if (combined.status !== 200) throw new GithubIndisponible(`GitHub a répondu HTTP ${combined.status}.`);
  const statuses = arr(obj(combined.json)?.statuses).map((s) => ({ state: str(obj(s)?.state) }));
  return summarizeChecks(runs, statuses);
}

/** Vrai si le dernier avis (hors simples commentaires) d'au moins un relecteur demande des modifications. */
async function readChangesRequested(repo: string, number: number, deps: GithubDeps): Promise<boolean> {
  const reviews = await paginate(`/repos/${repo}/pulls/${number}/reviews`, (j) => arr(j), deps);
  const latest = new Map<string, string>();
  for (const r of reviews) {
    const review = obj(r);
    const state = str(review?.state);
    const login = str(obj(review?.user)?.login) ?? "?";
    // Un simple commentaire ou un avis en brouillon ne remplace pas l'avis précédent ; un avis écarté (DISMISSED) l'annule.
    if (!state || state === "COMMENTED" || state === "PENDING") continue;
    latest.set(login, state);
  }
  return [...latest.values()].some((state) => state === "CHANGES_REQUESTED");
}

/** Modes git d'un lien symbolique et d'un sous-module. */
const SPECIAL_MODES = new Set(["120000", "160000"]);

/**
 * Chemins de la PR (nouveaux chemins ET anciens chemins des renommages) qui sont, dans l'arbre git du commit de tête, un lien symbolique
 * (120000) ou un sous-module (160000). `unreadable` vaut vrai si l'arbre est tronqué, illisible ou sa lecture refusée : l'appelant traite
 * alors la liste comme incomplète (refus), jamais comme saine.
 */
async function readSpecialFiles(repo: string, sha: string, files: PullRequestLive["files"], deps: GithubDeps): Promise<{ paths: string[]; unreadable: boolean }> {
  const wanted = new Set<string>();
  for (const f of files) {
    if (typeof f === "string") wanted.add(f);
    else {
      wanted.add(f.path);
      if (f.previousPath) wanted.add(f.previousPath);
    }
  }
  if (wanted.size === 0) return { paths: [], unreadable: false };
  const { status, json } = await call(`/repos/${repo}/git/trees/${sha}?recursive=1`, { method: "GET" }, deps);
  const tree = obj(json);
  if (status !== 200 || !tree || !Array.isArray(tree.tree) || tree.truncated === true) return { paths: [], unreadable: true };
  const paths: string[] = [];
  for (const raw of tree.tree) {
    const entry = obj(raw);
    const path = str(entry?.path);
    const mode = str(entry?.mode);
    if (path && mode && wanted.has(path) && SPECIAL_MODES.has(mode)) paths.push(path);
  }
  return { paths, unreadable: false };
}

/**
 * Lit l'état d'une pull request tel que GitHub le donne maintenant (jamais déduit de la base) : statut, brouillon, commit de tête, branche cible,
 * absence de conflit, synthèse des contrôles du commit de tête, modifications demandées, fichiers touchés. `null` si elle n'existe pas (404).
 */
export async function getPullRequestLive(repo: string, number: number, deps: GithubDeps = {}): Promise<PullRequestLive | null> {
  assertRepo(repo, number);
  const { status, json } = await call(`/repos/${repo}/pulls/${number}`, { method: "GET" }, deps);
  if (status === 404) return null;
  const pr = obj(json);
  if (status !== 200 || !pr) throw new GithubIndisponible(`GitHub a répondu HTTP ${status}.`);
  const headSha = str(obj(pr.head)?.sha);
  if (!headSha) throw new GithubIndisponible("Réponse GitHub illisible (commit de tête absent).");
  assertSha(headSha);
  const merged = pr.merged === true || (typeof pr.merged_at === "string" && pr.merged_at !== "");
  const checks = await readChecks(repo, headSha, deps);
  const changesRequested = await readChangesRequested(repo, number, deps);
  const { items: fileItems, fullLastPage } = await paginateWithInfo(`/repos/${repo}/pulls/${number}/files`, (j) => arr(j), deps);
  const files: PullRequestLive["files"] = [];
  const removedFiles: string[] = [];
  for (const raw of fileItems) {
    const f = obj(raw);
    const path = str(f?.filename);
    if (!path) continue;
    const previousPath = str(f?.previous_filename);
    if (str(f?.status) === "removed") removedFiles.push(path);
    files.push(previousPath && previousPath !== path ? { path, previousPath } : path);
  }
  const changedFiles = typeof pr.changed_files === "number" ? pr.changed_files : null;
  // Liste incomplète : moins de fichiers lus que la PR n'en annonce, ou plafond de pages atteint sur une page pleine.
  const filesListTruncated = fullLastPage || (changedFiles !== null && files.length < changedFiles);
  const headRepo = str(obj(obj(pr.head)?.repo)?.full_name);
  // Modes des fichiers de la PR dans l'arbre du commit de tête : lien symbolique ou sous-module = contrôle humain. Un arbre illisible ou
  // tronqué rend la liste inexploitable : on la déclare tronquée plutôt que de laisser passer un lien que l'on n'a pas pu voir.
  const special = await readSpecialFiles(headRepo ?? repo, headSha, files, deps);
  const filesTruncated = filesListTruncated || special.unreadable;
  return {
    number,
    state: merged ? "MERGED" : pr.state === "open" ? "OPEN" : "CLOSED",
    draft: pr.draft === true,
    headSha,
    baseRef: str(obj(pr.base)?.ref) ?? "",
    mergeable: typeof pr.mergeable === "boolean" ? pr.mergeable : null,
    checks,
    changesRequested,
    headRef: str(obj(pr.head)?.ref) ?? "",
    // Dépôt de tête inconnu (fork supprimé) : chaîne vide, jamais égale au dépôt de base.
    headRepoFullName: headRepo ?? "",
    files,
    specialFiles: special.paths,
    ...(removedFiles.length > 0 ? { removedFiles } : {}),
    ...(filesTruncated ? { filesTruncated: true } : {}),
    ...(changedFiles !== null ? { changedFiles } : {}),
    ...(Number.isSafeInteger(pr.additions) && Number.isSafeInteger(pr.deletions) ? { changedLines: Number(pr.additions) + Number(pr.deletions) } : {}),
  };
}

export interface OpenPullRequestInfo {
  number: number;
  url: string;
  headRef: string;
  headSha: string;
}

/** Pull requests OUVERTES du dépôt dont la branche de tête (du même dépôt, pas d'un fork) commence par `prefix`. */
export async function findOpenPullRequestsByHeadPrefix(repo: string, prefix: string, deps: GithubDeps = {}): Promise<OpenPullRequestInfo[]> {
  assertRepoOnly(repo);
  if (prefix === "") throw new GithubIndisponible("Préfixe de branche vide.");
  const items = await paginate(`/repos/${repo}/pulls?state=open`, (j) => arr(j), deps);
  const found: OpenPullRequestInfo[] = [];
  for (const raw of items) {
    const p = obj(raw);
    const head = obj(p?.head);
    const headRef = str(head?.ref);
    const headSha = str(head?.sha);
    const headRepo = str(obj(head?.repo)?.full_name);
    if (!p || typeof p.number !== "number" || !headRef || !headSha) continue;
    if (!headRef.startsWith(prefix) || !headRepo || headRepo.toLowerCase() !== repo.toLowerCase()) continue;
    found.push({ number: p.number, url: str(p.html_url) ?? `https://github.com/${repo}/pull/${p.number}`, headRef, headSha });
  }
  return found;
}

// ── Fusion ──────────────────────────────────────────────────

export type MergeRefusal = "STALE_SHA" | "CONFLICT" | "REFUSED";

export interface MergePullRequestResult {
  merged: boolean;
  commitSha: string | null;
  message: string;
  reason?: MergeRefusal;
}

/**
 * Fusion en squash épinglée sur le commit `sha` : GitHub refuse (409) si la pull request a reçu un commit depuis. Un refus ne lève pas
 * (`merged: false` et `reason`). Lève `GithubIndisponible` sans jeton, sur erreur réseau ou erreur de GitHub (5xx) : l'appelant ne sait alors
 * pas si la fusion a eu lieu et doit relire l'état réel.
 */
export async function mergePullRequest(
  repo: string,
  number: number,
  opts: { sha: string; method: "squash"; title?: string },
  deps: GithubDeps = {},
): Promise<MergePullRequestResult> {
  assertRepo(repo, number);
  assertSha(opts.sha);
  const body: Record<string, unknown> = { sha: opts.sha, merge_method: opts.method };
  if (opts.title) body.commit_title = opts.title.slice(0, 250);
  const { status, json } = await call(`/repos/${repo}/pulls/${number}/merge`, { method: "PUT", body }, deps);
  const message = githubMessage(json);
  if (status === 200) {
    const res = obj(json);
    if (res?.merged === true) return { merged: true, commitSha: str(res.sha), message: message || "Fusionnée." };
    if (res?.merged === false) return { merged: false, commitSha: null, message: message || "GitHub n'a pas fusionné la pull request.", reason: "REFUSED" };
    throw new GithubIndisponible("Réponse GitHub illisible après la demande de fusion.");
  }
  if (status === 409) return { merged: false, commitSha: null, message: message || "Le commit de tête a changé depuis la vérification.", reason: "STALE_SHA" };
  if (status === 405) {
    // « Base branch was modified » : la branche cible a bougé pendant l'appel, rien de définitif. Résultat incertain, réévalué au passage suivant.
    if (/base branch was modified/i.test(message)) throw new GithubIndisponible("La branche cible a été modifiée pendant la fusion : nouvel essai au prochain passage.");
    // Le conflit se tranche sur l'état réel de la pull request (champ mergeable), pas sur le texte du refus.
    const reread = await call(`/repos/${repo}/pulls/${number}`, { method: "GET" }, deps);
    const mergeable = reread.status === 200 ? obj(reread.json)?.mergeable : undefined;
    // GitHub recalcule encore (mergeable nul) et le refus parle de conflit : rien de définitif, nouvel essai au passage suivant.
    if (mergeable === null && /not mergeable|conflict/i.test(message)) throw new GithubIndisponible("GitHub recalcule la possibilité de fusionner : nouvel essai au prochain passage.");
    return { merged: false, commitSha: null, message: message || "Fusion refusée.", reason: mergeable === false ? "CONFLICT" : "REFUSED" };
  }
  if (status >= 500 || status === 429) throw new GithubIndisponible(`GitHub a répondu HTTP ${status} à la demande de fusion.`);
  return { merged: false, commitSha: null, message: message || `GitHub a refusé la fusion (HTTP ${status}).`, reason: "REFUSED" };
}

/**
 * Le commit `sha` est-il contenu dans la branche `branch` ? Lecture seule. Faux si la branche ou le commit n'existe pas ; lève
 * `GithubIndisponible` si GitHub ne permet pas de répondre.
 */
export async function isCommitInBranch(repo: string, opts: { sha: string; branch: string }, deps: GithubDeps = {}): Promise<boolean> {
  assertRepoOnly(repo);
  if (!/^[a-f0-9]{40}$/i.test(opts.sha) || !opts.branch.trim()) throw new GithubIndisponible("Comparaison Git invalide.");
  const { status, json } = await call(`/repos/${repo}/compare/${opts.sha}...${encodeURIComponent(opts.branch)}?per_page=1`, { method: "GET" }, deps);
  if (status === 404) return false;
  const relation = status === 200 ? str(obj(json)?.status) : null;
  if (!relation) throw new GithubIndisponible(`Comparaison de commits illisible (HTTP ${status}).`);
  return relation === "ahead" || relation === "identical";
}

/** Commit et date de fusion d'une pull request (`merged` faux si elle n'est pas fusionnée). Lève `GithubIndisponible` si elle est introuvable. */
export async function getMergeInfo(repo: string, number: number, deps: GithubDeps = {}): Promise<{ merged: boolean; commitSha: string | null; mergedAt: Date | null }> {
  assertRepo(repo, number);
  const { status, json } = await call(`/repos/${repo}/pulls/${number}`, { method: "GET" }, deps);
  const pr = obj(json);
  if (status === 404) throw new GithubIndisponible("Pull request introuvable sur GitHub.");
  if (status !== 200 || !pr) throw new GithubIndisponible(`GitHub a répondu HTTP ${status}.`);
  const mergedAtRaw = str(pr.merged_at);
  const mergedAt = mergedAtRaw && !Number.isNaN(Date.parse(mergedAtRaw)) ? new Date(mergedAtRaw) : null;
  const merged = pr.merged === true || mergedAt !== null;
  return { merged, commitSha: merged ? str(pr.merge_commit_sha) : null, mergedAt };
}

// ── Branche par défaut et GitHub Actions ────────────────────

export async function getDefaultBranch(repo: string, deps: GithubDeps = {}): Promise<string> {
  assertRepoOnly(repo);
  const { status, json } = await call(`/repos/${repo}`, { method: "GET" }, deps);
  if (status === 404) throw new GithubIndisponible("Dépôt introuvable sur GitHub.");
  const branch = status === 200 ? str(obj(json)?.default_branch) : null;
  if (!branch) throw new GithubIndisponible(`Branche par défaut illisible (HTTP ${status}).`);
  return branch;
}

export interface WorkflowRunInfo {
  id: number;
  name: string;
  path?: string;
  status: "QUEUED" | "IN_PROGRESS" | "COMPLETED";
  conclusion: "SUCCESS" | "FAILURE" | "CANCELLED" | "OTHER" | null;
  url: string;
}

interface WorkflowRunRaw {
  run: WorkflowRunInfo;
  workflowId: number | null;
  createdAt: Date | null;
}

function toWorkflowRun(raw: unknown): WorkflowRunRaw | null {
  const r = obj(raw);
  if (!r || typeof r.id !== "number") return null;
  const status = r.status === "completed" ? "COMPLETED" : r.status === "in_progress" ? "IN_PROGRESS" : "QUEUED";
  const c = str(r.conclusion);
  const conclusion: WorkflowRunInfo["conclusion"] =
    c === null ? null : c === "success" ? "SUCCESS" : c === "failure" || c === "timed_out" ? "FAILURE" : c === "cancelled" ? "CANCELLED" : "OTHER";
  const created = str(r.created_at);
  const path = str(r.path);
  return {
    run: { id: r.id, name: str(r.name) ?? "workflow", ...(path ? { path } : {}), status, conclusion: status === "COMPLETED" ? (conclusion ?? "OTHER") : conclusion, url: str(r.html_url) ?? "" },
    workflowId: typeof r.workflow_id === "number" ? r.workflow_id : null,
    createdAt: created && !Number.isNaN(Date.parse(created)) ? new Date(created) : null,
  };
}

/** Exécutions de workflow GitHub Actions du commit `sha` sur la branche `branch`. */
export async function listWorkflowRuns(repo: string, opts: { sha: string; branch: string }, deps: GithubDeps = {}): Promise<WorkflowRunInfo[]> {
  assertRepoOnly(repo);
  assertSha(opts.sha);
  const qs = `head_sha=${encodeURIComponent(opts.sha)}&branch=${encodeURIComponent(opts.branch)}&per_page=${PAGE_SIZE}`;
  const { status, json } = await call(`/repos/${repo}/actions/runs?${qs}`, { method: "GET" }, deps);
  if (status !== 200) throw new GithubIndisponible(`GitHub a répondu HTTP ${status}.`);
  return arr(obj(json)?.workflow_runs)
    .map(toWorkflowRun)
    .filter((r): r is WorkflowRunRaw => r !== null)
    .map((r) => r.run);
}

const HEALTH_WINDOW_DAYS = 14;

/**
 * Santé de la branche par défaut : pour chaque workflow, sa dernière exécution TERMINÉE ; la branche est saine si aucune de ces
 * dernières exécutions (des 14 derniers jours) n'est en échec.
 */
export async function getDefaultBranchHealth(repo: string, deps: GithubDeps = {}, now: Date = new Date()): Promise<{ healthy: boolean; detail: string }> {
  const branch = await getDefaultBranch(repo, deps);
  const { status, json } = await call(`/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=50`, { method: "GET" }, deps);
  if (status !== 200) throw new GithubIndisponible(`GitHub a répondu HTTP ${status}.`);
  const runs = arr(obj(json)?.workflow_runs)
    .map(toWorkflowRun)
    .filter((r): r is WorkflowRunRaw => r !== null && r.run.status === "COMPLETED");
  const since = now.getTime() - HEALTH_WINDOW_DAYS * 86_400_000;
  const latest = new Map<string, WorkflowRunRaw>();
  for (const run of runs) {
    const key = run.workflowId !== null ? String(run.workflowId) : run.run.name;
    const current = latest.get(key);
    if (!current || (run.createdAt?.getTime() ?? 0) > (current.createdAt?.getTime() ?? 0)) latest.set(key, run);
  }
  const failing = [...latest.values()].filter((r) => r.run.conclusion === "FAILURE" && (r.createdAt === null || r.createdAt.getTime() >= since));
  if (failing.length > 0) {
    const names = [...new Set(failing.map((r) => `« ${r.run.name} »`))].join(", ");
    return { healthy: false, detail: `Le dernier passage du workflow ${names} sur la branche ${branch} est en échec.` };
  }
  if (latest.size === 0) return { healthy: true, detail: `Aucune exécution de workflow terminée sur la branche ${branch}.` };
  return { healthy: true, detail: `Les derniers workflows de la branche ${branch} sont sans échec.` };
}

// ── Retour arrière (GraphQL) ────────────────────────────────

async function getPullRequestHeadSha(repo: string, number: number, deps: GithubDeps): Promise<string | null> {
  const { status, json } = await call(`/repos/${repo}/pulls/${number}`, { method: "GET" }, deps);
  return status === 200 ? str(obj(obj(json)?.head)?.sha) : null;
}

/**
 * Ouvre une pull request qui annule la pull request fusionnée `number` (mutation GraphQL `revertPullRequest`, la seule façon d'annuler une
 * fusion sans client git). Lève `GithubIndisponible` (message masqué) si GitHub répond par une erreur.
 */
export async function createRevertPullRequest(
  repo: string,
  number: number,
  opts: { title: string; body: string },
  deps: GithubDeps = {},
): Promise<{ number: number; url: string; headSha: string }> {
  assertRepo(repo, number);
  const original = await call(`/repos/${repo}/pulls/${number}`, { method: "GET" }, deps);
  if (original.status === 404) throw new GithubIndisponible("Pull request introuvable sur GitHub.");
  const nodeId = original.status === 200 ? str(obj(original.json)?.node_id) : null;
  if (!nodeId) throw new GithubIndisponible(`Identifiant de la pull request illisible (HTTP ${original.status}).`);
  const query = "mutation($input: RevertPullRequestInput!) { revertPullRequest(input: $input) { revertPullRequest { number url headRefOid } } }";
  const { status, json } = await call(
    `${API}/graphql`,
    { method: "POST", body: { query, variables: { input: { pullRequestId: nodeId, title: opts.title.slice(0, 250), body: opts.body.slice(0, 5000) } } } },
    deps,
  );
  if (status !== 200) throw new GithubIndisponible(`GitHub a répondu HTTP ${status} au retour arrière.`);
  const errors = arr(obj(json)?.errors);
  if (errors.length > 0) {
    const text = errors.map((e) => str(obj(e)?.message) ?? "erreur").join(" ; ");
    throw new GithubIndisponible(`GitHub a refusé le retour arrière (${maskSecrets(text).slice(0, 300)}).`);
  }
  const pr = obj(obj(obj(obj(json)?.data)?.revertPullRequest)?.revertPullRequest);
  const revertNumber = typeof pr?.number === "number" ? pr.number : null;
  if (!pr || revertNumber === null) throw new GithubIndisponible("Réponse GitHub illisible après le retour arrière.");
  let headSha = str(pr.headRefOid);
  if (!headSha) {
    headSha = await getPullRequestHeadSha(repo, revertNumber, deps);
    if (!headSha) throw new GithubIndisponible("Commit de tête de la pull request de retour arrière illisible.");
  }
  return { number: revertNumber, url: str(pr.url) ?? `https://github.com/${repo}/pull/${revertNumber}`, headSha };
}

// ── Pull request d'un seul fichier (état des lieux) ─────────

/** Seules les branches de l'état des lieux sont créées ou réutilisées : jamais une branche de PR de code. */
export const FILE_PR_BRANCH_PREFIX = "claude/etat-des-lieux-";

const encodeSegments =(path: string): string => path.split("/").map(encodeURIComponent).join("/");

/** Chemin accepté pour un fichier de rapport : sous `docs/seo/rapports/`, relatif, sans « .. ». Renvoie le motif de refus, ou null. */
export function reportPathProblem(path: string): string | null {
  if (path.includes("..") || path.includes("\\") || path.startsWith("/") || path.includes("//")) return "Chemin de fichier invalide.";
  if (!path.startsWith(`${SITE_REPORTS_DIR}/`) || path.length <= SITE_REPORTS_DIR.length + 1) return `Seuls les fichiers de ${SITE_REPORTS_DIR}/ peuvent être versés.`;
  return null;
}

/**
 * Ouvre une pull request qui ajoute (ou remplace) UN SEUL fichier de `docs/seo/rapports/` sur une branche `claude/…` créée à partir de la
 * branche par défaut. Idempotente : si la branche existe déjà elle est réutilisée (fichier remplacé), et une pull request déjà ouverte pour
 * cette branche est renvoyée sans doublon. Ne pousse jamais sur la branche par défaut.
 */
export async function createFilePullRequest(
  repo: string,
  opts: { branch: string; path: string; content: string; title: string; body: string },
  deps: GithubDeps = {},
): Promise<{ number: number; url: string }> {
  assertRepoOnly(repo);
  if (!opts.branch.startsWith(FILE_PR_BRANCH_PREFIX) || opts.branch.length <= FILE_PR_BRANCH_PREFIX.length || opts.branch.includes("..") || /[\s~^:?*[\\]/.test(opts.branch)) {
    throw new GithubIndisponible(`Le nom de branche doit commencer par « ${FILE_PR_BRANCH_PREFIX} » (et commencer par « claude/ ») et être valide.`);
  }
  const problem = reportPathProblem(opts.path);
  if (problem) throw new GithubIndisponible(problem);

  const owner = repo.split("/")[0];
  const base = await getDefaultBranch(repo, deps);
  const branchRef = `/repos/${repo}/git/ref/heads/${encodeSegments(opts.branch)}`;

  // 1. La branche : réutilisée si elle existe, sinon créée à partir de la tête de la branche par défaut.
  const existing = await call(branchRef, { method: "GET" }, deps);
  if (existing.status !== 200 && existing.status !== 404) throw new GithubIndisponible(`GitHub a répondu HTTP ${existing.status}.`);
  if (existing.status === 404) {
    const baseRef = await call(`/repos/${repo}/git/ref/heads/${encodeSegments(base)}`, { method: "GET" }, deps);
    const baseSha = baseRef.status === 200 ? str(obj(obj(baseRef.json)?.object)?.sha) : null;
    if (!baseSha) throw new GithubIndisponible(`Tête de la branche ${base} illisible (HTTP ${baseRef.status}).`);
    const created = await call(`/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${opts.branch}`, sha: baseSha } }, deps);
    // 422 : la branche vient d'être créée par un autre passage, on la réutilise.
    if (created.status !== 201 && created.status !== 422) throw new GithubIndisponible(`GitHub a refusé la création de la branche (HTTP ${created.status}).`);
  }

  // 2. Le fichier : créé, remplacé (avec le sha de l'ancienne version), ou laissé tel quel s'il est déjà identique.
  const encoded = Buffer.from(opts.content, "utf8").toString("base64");
  const contentsPath = `/repos/${repo}/contents/${encodeSegments(opts.path)}`;
  const current = await call(`${contentsPath}?ref=${encodeURIComponent(opts.branch)}`, { method: "GET" }, deps);
  if (current.status !== 200 && current.status !== 404) throw new GithubIndisponible(`GitHub a répondu HTTP ${current.status}.`);
  const currentFile = current.status === 200 ? obj(current.json) : null;
  const currentSha = str(currentFile?.sha);
  const currentContent = (str(currentFile?.content) ?? "").replace(/\s+/g, "");
  if (!currentFile || currentContent !== encoded) {
    const put = await call(
      contentsPath,
      { method: "PUT", body: { message: opts.title.slice(0, 250), content: encoded, branch: opts.branch, ...(currentSha ? { sha: currentSha } : {}) } },
      deps,
    );
    if (put.status !== 200 && put.status !== 201) throw new GithubIndisponible(`GitHub a refusé l'enregistrement du fichier (HTTP ${put.status}).`);
  }

  // 3. La pull request : celle qui existe déjà pour cette branche, sinon une nouvelle.
  const findOpen = async (): Promise<{ number: number; url: string } | null> => {
    const q = `head=${encodeURIComponent(`${owner}:${opts.branch}`)}&base=${encodeURIComponent(base)}&state=open&per_page=1`;
    const list = await call(`/repos/${repo}/pulls?${q}`, { method: "GET" }, deps);
    if (list.status !== 200) throw new GithubIndisponible(`GitHub a répondu HTTP ${list.status}.`);
    const first = obj(arr(list.json)[0]);
    return first && typeof first.number === "number" ? { number: first.number, url: str(first.html_url) ?? `https://github.com/${repo}/pull/${first.number}` } : null;
  };
  const already = await findOpen();
  if (already) {
    // Une pull request déjà ouverte sur cette branche n'est réutilisée que si elle ne touche que NOTRE fichier.
    const touched = await paginate(`/repos/${repo}/pulls/${already.number}/files`, (j) => arr(j), deps);
    const others = touched.map((x) => str(obj(x)?.filename)).filter((x) => x !== opts.path);
    if (others.length > 0) throw new GithubIndisponible(`La pull request n°${already.number} de cette branche touche d'autres fichiers : elle n'est pas réutilisée.`);
    return already;
  }
  const opened = await call(`/repos/${repo}/pulls`, { method: "POST", body: { title: opts.title.slice(0, 250), head: opts.branch, base, body: opts.body.slice(0, 5000) } }, deps);
  const pr = obj(opened.json);
  if (opened.status === 201 && pr && typeof pr.number === "number") return { number: pr.number, url: str(pr.html_url) ?? `https://github.com/${repo}/pull/${pr.number}` };
  if (opened.status === 422) {
    const raced = await findOpen();
    if (raced) return raced;
  }
  const detail = githubMessage(opened.json);
  throw new GithubIndisponible(`GitHub a refusé l'ouverture de la pull request (HTTP ${opened.status}${detail ? ` : ${detail}` : ""}).`);
}

/** Lecture GitHub (GET seulement) pour les modules de lecture partagés (`pr-lecture.ts`) : aucune écriture ne passe par cette porte. */
export function appelGithubLecture(path: string, deps: GithubDeps): Promise<{ status: number; json: unknown }> {
  return call(path, { method: "GET" }, deps);
}
