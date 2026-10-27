import { maskSecrets } from "./masque";

/**
 * Client GitHub MINIMAL du superviseur (lecture d'une pull request, fermeture, commentaire). Le dashboard n'avait aucun accès GitHub :
 * ce module est le seul. Jeton lu dans `GITHUB_TOKEN` (à défaut `GH_TOKEN`) ; il doit être limité aux dépôts des sites (fine-grained,
 * « Pull requests : lecture et écriture » seulement). Sans jeton, les fonctions le disent (`GithubIndisponible`) au lieu d'échouer
 * obscurément : l'appelant journalise et continue. Jamais de fusion, jamais de suppression de branche, jamais de poussée.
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
  /** Jeton de remplacement (tests) ; sinon l'environnement. */
  token?: string | null;
}

/** Jeton GitHub du serveur, ou null. */
export function githubToken(env: NodeJS.ProcessEnv = process.env): string | null {
  const t = (env.GITHUB_TOKEN ?? env.GH_TOKEN ?? "").trim();
  return t === "" ? null : t;
}

async function call(path: string, init: { method: string; body?: unknown }, deps: GithubDeps): Promise<{ status: number; json: unknown }> {
  const token = deps.token === undefined ? githubToken() : deps.token;
  if (!token) throw new GithubIndisponible("Aucun jeton GitHub (GITHUB_TOKEN) n'est configuré côté serveur.");
  const doFetch = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${API}${path}`, {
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
