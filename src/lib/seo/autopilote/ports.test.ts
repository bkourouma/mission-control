import { afterEach, describe, expect, it, vi } from "vitest";
import { GithubIndisponible } from "../superviseur/github";
import { createGithubPort } from "./ports";

/** Port GitHub réel : faux fetch, aucun réseau. Les écritures passent par le jeton de fusion, jamais par GITHUB_TOKEN. */

const MERGE = "merge-token-AAAAAAAAAAAAAAAAAAAA";
const OTHER = "github-token-BBBBBBBBBBBBBBBBBBBB";

function fakeFetch(json: unknown = { default_branch: "master" }, status = 200) {
  const calls: Array<{ url: string; method: string; auth: string }> = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", auth: String((init?.headers as Record<string, string>).Authorization) });
    return { status, json: async () => json } as unknown as Response;
  });
  return { fetch: impl as unknown as typeof fetch, calls };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("createGithubPort", () => {
  it("utilise le jeton de fusion (GITHUB_MERGE_TOKEN) et jamais GITHUB_TOKEN ni GH_TOKEN", async () => {
    vi.stubEnv("GITHUB_MERGE_TOKEN", MERGE);
    vi.stubEnv("GITHUB_TOKEN", OTHER);
    vi.stubEnv("GH_TOKEN", OTHER);
    const f = fakeFetch();
    const port = createGithubPort({ fetch: f.fetch });
    expect(await port.getDefaultBranch("acme/site")).toBe("master");
    expect(f.calls[0].auth).toBe(`Bearer ${MERGE}`);
  });

  it("fusion épinglée : PUT avec le jeton de fusion", async () => {
    const f = fakeFetch({ merged: true, sha: "c".repeat(40), message: "ok" });
    const port = createGithubPort({ fetch: f.fetch, token: MERGE });
    const res = await port.mergePullRequest("acme/site", 7, { sha: "a".repeat(40), method: "squash" });
    expect(res).toMatchObject({ merged: true, commitSha: "c".repeat(40) });
    expect(f.calls[0]).toMatchObject({ method: "PUT", auth: `Bearer ${MERGE}` });
  });

  it("fermeture : commentaire facultatif, renvoie void", async () => {
    const f = fakeFetch({ number: 7, state: "closed", merged_at: null, head: { ref: "x" }, base: { ref: "main" } });
    const port = createGithubPort({ fetch: f.fetch, token: MERGE });
    await expect(port.closePullRequest("acme/site", 7)).resolves.toBeUndefined();
    expect(f.calls.every((c) => c.auth === `Bearer ${MERGE}`)).toBe(true);
  });

  it("jeton de fusion absent : les appels lèvent GithubIndisponible, même si GITHUB_TOKEN existe, sans réseau", async () => {
    vi.stubEnv("GITHUB_MERGE_TOKEN", "");
    vi.stubEnv("GITHUB_TOKEN", OTHER);
    const f = fakeFetch();
    const port = createGithubPort({ fetch: f.fetch });
    await expect(port.getPullRequest("acme/site", 7)).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(port.mergePullRequest("acme/site", 7, { sha: "a".repeat(40), method: "squash" })).rejects.toThrow(/GITHUB_MERGE_TOKEN/);
    await expect(port.getDefaultBranchHealth("acme/site")).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(port.createFilePullRequest("acme/site", { branch: "claude/x", path: "docs/seo/rapports/a.md", content: "x", title: "t", body: "b" })).rejects.toBeInstanceOf(GithubIndisponible);
    expect(f.calls).toHaveLength(0);
  });

  it("jeton explicitement nul : aucun appel, même avec GITHUB_MERGE_TOKEN dans l'environnement", async () => {
    vi.stubEnv("GITHUB_MERGE_TOKEN", MERGE);
    const f = fakeFetch();
    await expect(createGithubPort({ fetch: f.fetch, token: null }).getDefaultBranch("acme/site")).rejects.toBeInstanceOf(GithubIndisponible);
    expect(f.calls).toHaveLength(0);
  });

  it("branche toutes les méthodes de l'interface", () => {
    const port = createGithubPort({ token: MERGE });
    expect(Object.keys(port).sort()).toEqual(
      [
        "closePullRequest",
        "createFilePullRequest",
        "createRevertPullRequest",
        "findOpenPullRequestsByHeadPrefix",
        "getDefaultBranch",
        "getDefaultBranchHealth",
        "getMergeInfo",
        "getPullRequest",
        "isCommitInBranch",
        "listWorkflowRuns",
        "mergePullRequest",
      ].sort(),
    );
  });
});
