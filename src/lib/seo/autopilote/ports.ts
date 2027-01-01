/**
 * Ports de l'autopilote vers GitHub : une interface injectable (les tests fournissent un faux) et sa fabrique réelle.
 * Les écritures passent par le jeton de fusion (GITHUB_MERGE_TOKEN), jamais par GITHUB_TOKEN ni GH_TOKEN.
 */
import * as github from "../superviseur/github";
import { mergeToken } from "./config";
import type { MERGE_METHOD, PullRequestLive } from "./types";

export type WorkflowRunLive = {
  id: number;
  name: string;
  /** Chemin du fichier de workflow (ex. « .github/workflows/deploy.yml »), s'il est connu. */
  path?: string;
  status: "QUEUED" | "IN_PROGRESS" | "COMPLETED";
  conclusion: "SUCCESS" | "FAILURE" | "CANCELLED" | "OTHER" | null;
  url: string;
};

/** Pourquoi GitHub n'a pas fusionné : commit de tête modifié depuis la vérification, conflit, ou refus (protection de branche, contrôles). */
export type MergeRefusalReason = "STALE_SHA" | "CONFLICT" | "REFUSED";

export interface AutopilotGithub {
  getPullRequest(repo: string, number: number): Promise<PullRequestLive | null>;
  /** Fusion épinglée sur `sha` : GitHub refuse si la PR a reçu un commit depuis. Ne lève pas pour un refus : `merged: false` + `reason`. */
  mergePullRequest(
    repo: string,
    number: number,
    opts: { sha: string; method: typeof MERGE_METHOD; title?: string },
  ): Promise<{ merged: boolean; commitSha: string | null; message: string; reason?: MergeRefusalReason }>;
  /** Commit de fusion et date de fusion d'une PR déjà fusionnée (`merged` faux si elle ne l'est pas). */
  getMergeInfo(repo: string, number: number): Promise<{ merged: boolean; commitSha: string | null; mergedAt: Date | null }>;
  /** Exécutions de workflow GitHub Actions du commit `sha` sur la branche `branch`. */
  listWorkflowRuns(repo: string, opts: { sha: string; branch: string }): Promise<WorkflowRunLive[]>;
  /** Santé de la branche par défaut : le dernier workflow terminé de chaque workflow récent est-il sans échec ? */
  getDefaultBranchHealth(repo: string): Promise<{ healthy: boolean; detail: string }>;
  /** Ouvre une PR qui annule la PR fusionnée `number` (GraphQL `revertPullRequest`). Jamais de poussée sur la branche par défaut. */
  createRevertPullRequest(repo: string, number: number, opts: { title: string; body: string }): Promise<{ number: number; url: string; headSha: string }>;
  /** Ferme une PR sans la fusionner (PR de retour arrière jugée incorrecte). Idempotent. */
  closePullRequest(repo: string, number: number, comment?: string): Promise<void>;
  /** Ouvre une PR d'un seul fichier sur une branche `claude/…` (état des lieux). */
  createFilePullRequest(
    repo: string,
    opts: { branch: string; path: string; content: string; title: string; body: string },
  ): Promise<{ number: number; url: string }>;
  getDefaultBranch(repo: string): Promise<string>;
  /** Le commit est-il contenu dans cette branche ? Sert à savoir si le site d'essai a été construit avec le commit actuel d'une PR. */
  isCommitInBranch(repo: string, opts: { sha: string; branch: string }): Promise<boolean>;
  /** Pull requests OUVERTES du dépôt (branche de tête du même dépôt, pas d'un fork) dont la branche de tête commence par `prefix`. */
  findOpenPullRequestsByHeadPrefix(repo: string, prefix: string): Promise<{ number: number; url: string; headRef: string; headSha: string }[]>;
}

/** Horloge injectable pour les tests. */
export type AutopilotClock = () => Date;

/**
 * Dépendances injectables des étapes du cycle (tests : faux port GitHub, faux `fetch`, environnement simulé). Chaque étape les reçoit en
 * second paramètre facultatif ; le cycle ne les fournit pas (valeurs réelles par défaut).
 */
export interface AutopilotStepDeps {
  github?: AutopilotGithub;
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  /** Contrôle en ligne : autorise les hôtes locaux (127.0.0.1, localhost) et le protocole `http` pour les serveurs de test. */
  allowLocalSites?: boolean;
}

/**
 * Port réel : chaque méthode appelle le client GitHub (superviseur/github.ts) avec le jeton de fusion `GITHUB_MERGE_TOKEN`
 * (lu à chaque appel). Jeton absent : les appels lèvent `GithubIndisponible`. `deps.token` remplace le jeton (tests).
 */
export function createGithubPort(deps: { fetch?: typeof fetch; token?: string | null } = {}): AutopilotGithub {
  const gh = (): github.GithubDeps => ({
    fetch: deps.fetch,
    token: deps.token === undefined ? mergeToken() : deps.token,
    tokenName: "GITHUB_MERGE_TOKEN",
  });
  return {
    getPullRequest: (repo, number) => github.getPullRequestLive(repo, number, gh()),
    mergePullRequest: (repo, number, opts) => github.mergePullRequest(repo, number, opts, gh()),
    getMergeInfo: (repo, number) => github.getMergeInfo(repo, number, gh()),
    listWorkflowRuns: (repo, opts) => github.listWorkflowRuns(repo, opts, gh()),
    getDefaultBranchHealth: (repo) => github.getDefaultBranchHealth(repo, gh()),
    createRevertPullRequest: (repo, number, opts) => github.createRevertPullRequest(repo, number, opts, gh()),
    closePullRequest: async (repo, number, comment) => {
      await github.closePullRequest(repo, number, comment ? { comment } : {}, gh());
    },
    createFilePullRequest: (repo, opts) => github.createFilePullRequest(repo, opts, gh()),
    getDefaultBranch: (repo) => github.getDefaultBranch(repo, gh()),
    isCommitInBranch: (repo, opts) => github.isCommitInBranch(repo, opts, gh()),
    findOpenPullRequestsByHeadPrefix: (repo, prefix) => github.findOpenPullRequestsByHeadPrefix(repo, prefix, gh()),
  };
}
