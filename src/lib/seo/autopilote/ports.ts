/**
 * Ports de l'autopilote vers GitHub : une interface injectable (les tests fournissent un faux) et sa fabrique réelle.
 * Rempli par le client GitHub de l'autopilote (lecture des PR, fusion, workflows, PR de retour arrière et de rapport).
 */
import { NonImplemente } from "./erreurs";
import type { MERGE_METHOD, PullRequestLive } from "./types";

export type WorkflowRunLive = {
  id: number;
  name: string;
  status: "QUEUED" | "IN_PROGRESS" | "COMPLETED";
  conclusion: "SUCCESS" | "FAILURE" | "CANCELLED" | "OTHER" | null;
  url: string;
};

export interface AutopilotGithub {
  getPullRequest(repo: string, number: number): Promise<PullRequestLive | null>;
  mergePullRequest(
    repo: string,
    number: number,
    opts: { sha: string; method: typeof MERGE_METHOD; title?: string },
  ): Promise<{ merged: boolean; commitSha: string | null; message: string }>;
  listWorkflowRuns(repo: string, opts: { sha: string; branch: string }): Promise<WorkflowRunLive[]>;
  getDefaultBranchHealth(repo: string): Promise<{ healthy: boolean; detail: string }>;
  createRevertPullRequest(repo: string, number: number, opts: { title: string; body: string }): Promise<{ number: number; url: string; headSha: string }>;
  createFilePullRequest(
    repo: string,
    opts: { branch: string; path: string; content: string; title: string; body: string },
  ): Promise<{ number: number; url: string }>;
  getDefaultBranch(repo: string): Promise<string>;
}

/** Horloge injectable pour les tests. */
export type AutopilotClock = () => Date;

export function createGithubPort(): AutopilotGithub {
  const notImplemented = (name: string) => (): never => {
    throw new NonImplemente(name);
  };
  return {
    getPullRequest: notImplemented("getPullRequest"),
    mergePullRequest: notImplemented("mergePullRequest"),
    listWorkflowRuns: notImplemented("listWorkflowRuns"),
    getDefaultBranchHealth: notImplemented("getDefaultBranchHealth"),
    createRevertPullRequest: notImplemented("createRevertPullRequest"),
    createFilePullRequest: notImplemented("createFilePullRequest"),
    getDefaultBranch: notImplemented("getDefaultBranch"),
  };
}
