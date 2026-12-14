/**
 * Lecture d'une pull request GitHub (LECTURE SEULE) : module partagé, réutilisable par d'autres lots.
 *
 * API :
 * - `lirePullRequest(depot, numero, deps?)` : une PR (état, titre, branches, commit de fusion, date de fusion, fichiers touchés).
 *   `null` si la PR n'existe pas (404). Lève `GithubIndisponible` sans jeton, sur erreur réseau ou réponse inattendue.
 * - `listerPullRequestsFusionnees(depot, { depuis, max, brancheBase }, deps?)` : PR fusionnées depuis une date, sans les fichiers
 *   (`fichiers: []`) ; on lit les fichiers au besoin avec `lirePullRequest`.
 * - `lireFusionPullRequest(depot, numero, deps?)` : léger (UNE requête, sans fichiers) : état, date de fusion, commit de fusion et LOGIN de la
 *   personne qui a fusionné (`merged_by`). Sert à « qui a fusionné et quand » (suivi des fusions faites à la main).
 * - option `{ avecDiff: true }` de `lirePullRequest` : ajoute `diff`, le diff unifié reconstitué des fichiers (20 000 caractères au plus,
 *   aucune requête de plus : les `patch` viennent des mêmes pages de fichiers), et les statistiques par fichier.
 * - `creerPortLecturePr(deps?)` : les deux fonctions ci-dessus derrière l'interface injectable `PortLecturePr` (tests, autre jeton).
 * - `routesProbables(fichiers)` : HEURISTIQUE conservative qui déduit les routes publiques PROBABLES de chemins Next.js
 *   (`app/**\/page.tsx`, `pages/**`). Ce n'est jamais une certitude : une route peut venir d'un fichier non listé, d'un layout, etc.
 *
 * Le jeton par défaut est `GITHUB_TOKEN` (lecture) ; le jeton de fusion n'est jamais utilisé ici. Le titre d'une PR est un texte
 * tiers : borné à 200 caractères et masqué (`maskSecrets`) avant d'être renvoyé.
 */
import { appelGithubLecture, GithubIndisponible, type GithubDeps } from "./github";
import { maskSecrets } from "./masque";

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const PR_FICHIERS_MAX = 300;
const PAGE_FICHIERS = 100;
const PAGES_FICHIERS_MAX = 3;
const PAGES_LISTE_MAX = 10;
export const PR_TITRE_MAX = 200;
export const ROUTES_PROBABLES_MAX = 20;
export const PR_DIFF_MAX = 20_000;
/** Login GitHub : lettres, chiffres, tirets (et « [bot] ») ; tout autre texte est écarté (texte tiers). */
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

export interface LecturePr {
  depot: string;
  numero: number;
  etat: "OPEN" | "CLOSED" | "MERGED";
  /** Titre (texte tiers) : masqué et tronqué à 200 caractères. */
  titre: string;
  url: string;
  brancheTete: string;
  brancheBase: string;
  headSha: string;
  mergeCommitSha: string | null;
  mergedAt: Date | null;
  /** Login GitHub de la personne (ou du compte) qui a fusionné ; null si non fusionnée ou inconnu. */
  mergedBy: string | null;
  /** Chemins touchés (300 au plus) ; vide pour une liste de PR fusionnées. */
  fichiers: string[];
  fichiersTronques: boolean;
  /** Anciens chemins des fichiers renommés (`previous_filename`), 300 au plus ; absent s'il n'y a aucun renommage. */
  anciensChemins?: string[];
  /** Nombre total de fichiers annoncé par GitHub (`changed_files`), si connu. */
  nombreFichiers: number | null;
  /** Seulement avec `avecDiff` : diff unifié (texte tiers, masqué), 20 000 caractères au plus. */
  diff?: string;
  diffTronque?: boolean;
  /** Seulement avec `avecDiff` : statut et lignes ajoutées/supprimées par fichier (300 au plus). */
  statistiquesFichiers?: { fichier: string; statut: string; ajouts: number; suppressions: number }[];
}

/** Fusion d'une PR, lue légèrement (sans fichiers). */
export interface LectureFusion {
  depot: string;
  numero: number;
  etat: "OPEN" | "CLOSED" | "MERGED";
  mergedAt: Date | null;
  mergedBy: string | null;
  mergeCommitSha: string | null;
}

export interface OptionsListeFusionnees {
  depuis: Date;
  max: number;
  brancheBase?: string | null;
}

export interface PortLecturePr {
  lire(depot: string, numero: number, options?: { avecDiff?: boolean }): Promise<LecturePr | null>;
  listerFusionnees(depot: string, opts: OptionsListeFusionnees): Promise<LecturePr[]>;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function verifierDepot(depot: string): void {
  if (!REPO_RE.test(depot)) throw new GithubIndisponible("Nom de dépôt invalide.");
}

function verifierNumero(numero: number): void {
  if (!Number.isInteger(numero) || numero <= 0) throw new GithubIndisponible("Numéro de pull request invalide.");
}

function titreSur(brut: unknown): string {
  const masque = maskSecrets(typeof brut === "string" ? brut : "").replace(/\s+/g, " ").trim();
  return masque.length > PR_TITRE_MAX ? masque.slice(0, PR_TITRE_MAX) : masque;
}

function loginSur(v: unknown): string | null {
  const s = str(v);
  return s && LOGIN_RE.test(s) ? s : null;
}

function dateOuNull(v: unknown): Date | null {
  const s = str(v);
  if (!s || Number.isNaN(Date.parse(s))) return null;
  return new Date(s);
}

/** Convertit un objet « pull request » de l'API GitHub ; null si inutilisable. */
function convertir(depot: string, brut: unknown): LecturePr | null {
  const pr = obj(brut);
  if (!pr || typeof pr.number !== "number") return null;
  const mergedAt = dateOuNull(pr.merged_at);
  const fusionnee = pr.merged === true || mergedAt !== null;
  return {
    depot,
    numero: pr.number,
    etat: fusionnee ? "MERGED" : pr.state === "open" ? "OPEN" : "CLOSED",
    titre: titreSur(pr.title),
    url: str(pr.html_url) ?? `https://github.com/${depot}/pull/${pr.number}`,
    brancheTete: str(obj(pr.head)?.ref) ?? "",
    brancheBase: str(obj(pr.base)?.ref) ?? "",
    headSha: str(obj(pr.head)?.sha) ?? "",
    mergeCommitSha: fusionnee ? str(pr.merge_commit_sha) : null,
    mergedAt,
    mergedBy: fusionnee ? loginSur(obj(pr.merged_by)?.login) : null,
    fichiers: [],
    fichiersTronques: false,
    nombreFichiers: typeof pr.changed_files === "number" ? pr.changed_files : null,
  };
}

/** Lit une PR et ses fichiers (3 pages de 100 au plus, 300 chemins). `null` si elle n'existe pas. */
export async function lirePullRequest(depot: string, numero: number, deps: GithubDeps = {}, options: { avecDiff?: boolean } = {}): Promise<LecturePr | null> {
  verifierDepot(depot);
  verifierNumero(numero);
  const { status, json } = await appelGithubLecture(`/repos/${depot}/pulls/${numero}`, deps);
  if (status === 404) return null;
  const pr = status === 200 ? convertir(depot, json) : null;
  if (!pr) throw new GithubIndisponible(`GitHub a répondu HTTP ${status} (pull request illisible).`);
  const fichiers: string[] = [];
  const anciens: string[] = [];
  const stats: NonNullable<LecturePr["statistiquesFichiers"]> = [];
  let diff = "";
  let diffTronque = false;
  let pleine = false;
  for (let page = 1; page <= PAGES_FICHIERS_MAX; page += 1) {
    const r = await appelGithubLecture(`/repos/${depot}/pulls/${numero}/files?per_page=${PAGE_FICHIERS}&page=${page}`, deps);
    if (r.status !== 200 || !Array.isArray(r.json)) throw new GithubIndisponible(`GitHub a répondu HTTP ${r.status} (fichiers de la pull request).`);
    for (const f of r.json) {
      const o = obj(f);
      const nom = str(o?.filename);
      if (!nom) continue;
      fichiers.push(nom);
      const ancien = str(o?.previous_filename);
      if (ancien && anciens.length < PR_FICHIERS_MAX) anciens.push(ancien);
      if (options.avecDiff) {
        if (stats.length < PR_FICHIERS_MAX) stats.push({ fichier: nom, statut: str(o?.status) ?? "?", ajouts: typeof o?.additions === "number" ? o.additions : 0, suppressions: typeof o?.deletions === "number" ? o.deletions : 0 });
        const patch = str(o?.patch);
        const bloc = `--- ${nom} (${str(o?.status) ?? "?"})\n${patch ?? "(pas de diff texte : fichier binaire ou trop volumineux)"}\n`;
        if (diff.length >= PR_DIFF_MAX) diffTronque = true;
        else if (diff.length + bloc.length > PR_DIFF_MAX) {
          diff += bloc.slice(0, PR_DIFF_MAX - diff.length);
          diffTronque = true;
        } else diff += bloc;
      }
    }
    if (r.json.length < PAGE_FICHIERS) break;
    if (page === PAGES_FICHIERS_MAX) pleine = true;
  }
  const tronque = fichiers.length > PR_FICHIERS_MAX || pleine || (pr.nombreFichiers !== null && pr.nombreFichiers > Math.min(fichiers.length, PR_FICHIERS_MAX));
  const sortie: LecturePr = { ...pr, fichiers: fichiers.slice(0, PR_FICHIERS_MAX), fichiersTronques: tronque };
  if (anciens.length > 0) sortie.anciensChemins = anciens;
  if (options.avecDiff) {
    sortie.diff = maskSecrets(diff);
    sortie.diffTronque = diffTronque || tronque;
    sortie.statistiquesFichiers = stats;
  }
  return sortie;
}

/** Fusion d'une PR en UNE requête (sans fichiers) : `null` si elle n'existe pas. Lève `GithubIndisponible` sans jeton ou si GitHub répond mal. */
export async function lireFusionPullRequest(depot: string, numero: number, deps: GithubDeps = {}): Promise<LectureFusion | null> {
  verifierDepot(depot);
  verifierNumero(numero);
  const { status, json } = await appelGithubLecture(`/repos/${depot}/pulls/${numero}`, deps);
  if (status === 404) return null;
  const pr = status === 200 ? convertir(depot, json) : null;
  if (!pr) throw new GithubIndisponible(`GitHub a répondu HTTP ${status} (pull request illisible).`);
  return { depot, numero: pr.numero, etat: pr.etat, mergedAt: pr.mergedAt, mergedBy: pr.mergedBy, mergeCommitSha: pr.mergeCommitSha };
}

/** PR fusionnées depuis `depuis`, plus récentes d'abord, sans fichiers. Pagination bornée à 10 pages de 100. */
export async function listerPullRequestsFusionnees(depot: string, opts: OptionsListeFusionnees, deps: GithubDeps = {}): Promise<LecturePr[]> {
  verifierDepot(depot);
  const out: LecturePr[] = [];
  if (opts.max <= 0) return out;
  const depuisMs = opts.depuis.getTime();
  for (let page = 1; page <= PAGES_LISTE_MAX; page += 1) {
    const r = await appelGithubLecture(`/repos/${depot}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`, deps);
    if (r.status !== 200 || !Array.isArray(r.json)) throw new GithubIndisponible(`GitHub a répondu HTTP ${r.status} (liste des pull requests).`);
    let toutAncien = false;
    for (const brut of r.json) {
      const mis = dateOuNull(obj(brut)?.updated_at);
      if (mis && mis.getTime() < depuisMs) {
        toutAncien = true;
        break;
      }
      const pr = convertir(depot, brut);
      if (!pr || pr.etat !== "MERGED" || !pr.mergedAt || pr.mergedAt.getTime() < depuisMs) continue;
      if (opts.brancheBase && pr.brancheBase !== opts.brancheBase) continue;
      out.push(pr);
      if (out.length >= opts.max) return out;
    }
    if (toutAncien || r.json.length < 100) break;
  }
  return out;
}

/** Fabrique du port de lecture (jeton par défaut : `GITHUB_TOKEN`, lecture seule). */
export function creerPortLecturePr(deps: GithubDeps = {}): PortLecturePr {
  return {
    lire: (depot, numero, options) => lirePullRequest(depot, numero, deps, options),
    listerFusionnees: (depot, opts) => listerPullRequestsFusionnees(depot, opts, deps),
  };
}

const EXT_PAGE = /\.(tsx|jsx|ts|js|mdx)$/;

/**
 * Routes publiques PROBABLES déduites de chemins de fichiers Next.js (heuristique conservative, jamais une certitude) :
 * `app/**\/page.<ext>` (préfixe `src/` retiré, groupes `(x)` et routes parallèles `@x` retirés, `[slug]` conservé) et `pages/**`
 * (hors `api/`, `_app`, `_document`, `_error`). Dédoublonnées, triées, 20 au plus.
 */
export function routesProbables(fichiers: string[]): string[] {
  const routes = new Set<string>();
  for (const brut of fichiers) {
    let chemin = brut.replace(/\\/g, "/").replace(/^\.?\//, "");
    chemin = chemin.replace(/^src\//, "");
    let segments: string[] | null = null;
    if (chemin.startsWith("app/") && EXT_PAGE.test(chemin)) {
      const parts = chemin.slice(4).split("/");
      const fichier = parts.pop() ?? "";
      if (fichier.replace(EXT_PAGE, "") !== "page") continue;
      segments = parts;
    } else if (chemin.startsWith("pages/") && EXT_PAGE.test(chemin)) {
      const parts = chemin.slice(6).replace(EXT_PAGE, "").split("/");
      if (parts[0] === "api" || parts.some((p) => p === "_app" || p === "_document" || p === "_error")) continue;
      if (parts[parts.length - 1] === "index") parts.pop();
      segments = parts;
    }
    if (!segments) continue;
    const utiles = segments.filter((s) => s !== "" && !/^\(.*\)$/.test(s) && !s.startsWith("@"));
    if (utiles.some((s) => s.startsWith("_"))) continue; // dossier privé Next.js
    routes.add(`/${utiles.join("/")}`);
  }
  return [...routes].sort().slice(0, ROUTES_PROBABLES_MAX);
}
