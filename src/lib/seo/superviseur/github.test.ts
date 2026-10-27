import { describe, expect, it, vi } from "vitest";
import { checkPullRequestBranch, closePullRequest, getPullRequest, githubToken, GithubIndisponible } from "./github";

/** Client GitHub : fetch toujours injecté, aucun appel réseau. */

const TOKEN = "ghp_SECRETSECRETSECRETSECRETSECRET123456";
type Call = { url: string; method: string; body: unknown; headers: Record<string, string> };
type Reply = { status: number; json?: unknown };

function fakeFetch(responses: Array<Reply | Error>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    const next = responses.shift();
    if (!next) throw new Error("réponse non prévue");
    if (next instanceof Error) throw next;
    return { status: next.status, json: async () => (next.json === undefined ? Promise.reject(new Error("pas de corps")) : next.json) } as unknown as Response;
  });
  return { fetch: impl as unknown as typeof fetch, calls };
}

const pr = (over: Record<string, unknown> = {}) => ({
  number: 7,
  state: "open",
  merged_at: null,
  html_url: "https://github.com/acme/site/pull/7",
  head: { ref: "claude/seo-7", repo: { full_name: "acme/site" } },
  base: { ref: "main" },
  ...over,
});

describe("githubToken", () => {
  it("lit GITHUB_TOKEN puis GH_TOKEN, ignore le vide", () => {
    expect(githubToken({ GITHUB_TOKEN: " a ", GH_TOKEN: "b" } as unknown as NodeJS.ProcessEnv)).toBe("a");
    expect(githubToken({ GH_TOKEN: "b" } as unknown as NodeJS.ProcessEnv)).toBe("b");
    expect(githubToken({ GITHUB_TOKEN: "  " } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe("sans jeton", () => {
  it("lève GithubIndisponible sans appeler le réseau", async () => {
    const f = fakeFetch([]);
    await expect(getPullRequest("acme/site", 7, { fetch: f.fetch, token: null })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(closePullRequest("acme/site", 7, {}, { fetch: f.fetch, token: null })).rejects.toBeInstanceOf(GithubIndisponible);
    expect(f.calls).toHaveLength(0);
  });
});

describe("getPullRequest", () => {
  it("lit une pull request ouverte", async () => {
    const f = fakeFetch([{ status: 200, json: pr() }]);
    const res = await getPullRequest("acme/site", 7, { fetch: f.fetch, token: TOKEN });
    expect(res).toEqual({ number: 7, state: "OPEN", headRef: "claude/seo-7", baseRef: "main", headRepo: "acme/site", url: "https://github.com/acme/site/pull/7" });
    expect(f.calls[0]).toMatchObject({ method: "GET", url: "https://api.github.com/repos/acme/site/pulls/7" });
    expect(f.calls[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("MERGED quand merged_at est renseigné (même si state vaut closed)", async () => {
    const f = fakeFetch([{ status: 200, json: pr({ state: "closed", merged_at: "2026-10-01T00:00:00Z" }) }]);
    expect((await getPullRequest("acme/site", 7, { fetch: f.fetch, token: TOKEN }))?.state).toBe("MERGED");
  });

  it("CLOSED quand fermée sans fusion", async () => {
    const f = fakeFetch([{ status: 200, json: pr({ state: "closed" }) }]);
    expect((await getPullRequest("acme/site", 7, { fetch: f.fetch, token: TOKEN }))?.state).toBe("CLOSED");
  });

  it("404 : null", async () => {
    const f = fakeFetch([{ status: 404, json: { message: "Not Found" } }]);
    expect(await getPullRequest("acme/site", 7, { fetch: f.fetch, token: TOKEN })).toBeNull();
  });

  it("forme illisible ou statut inattendu : GithubIndisponible", async () => {
    await expect(getPullRequest("acme/site", 7, { fetch: fakeFetch([{ status: 200, json: { state: "open" } }]).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(getPullRequest("acme/site", 7, { fetch: fakeFetch([{ status: 200, json: "texte" }]).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(getPullRequest("acme/site", 7, { fetch: fakeFetch([{ status: 500 }]).fetch, token: TOKEN })).rejects.toThrow(/HTTP 500/);
  });

  it("nom de dépôt ou numéro invalide : refusé avant tout appel", async () => {
    const f = fakeFetch([]);
    for (const repo of ["acme", "acme/site/../x", "acme/si te", "../etc/passwd", ""]) {
      await expect(getPullRequest(repo, 7, { fetch: f.fetch, token: TOKEN })).rejects.toThrow(/dépôt invalide/);
    }
    await expect(getPullRequest("acme/site", 0, { fetch: f.fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    expect(f.calls).toHaveLength(0);
  });

  it("une erreur réseau ne fait jamais apparaître le jeton", async () => {
    const f = fakeFetch([new Error(`connexion refusée avec Authorization: Bearer ${TOKEN}`)]);
    const err = await getPullRequest("acme/site", 7, { fetch: f.fetch, token: TOKEN }).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(GithubIndisponible);
    expect((err as Error).message).not.toContain(TOKEN);
    expect((err as Error).message).not.toContain("SECRETSECRET");
  });
});

describe("closePullRequest", () => {
  it("poste le commentaire AVANT de fermer (PATCH state closed)", async () => {
    const f = fakeFetch([{ status: 200, json: pr() }, { status: 201, json: {} }, { status: 200, json: {} }]);
    const res = await closePullRequest("acme/site", 7, { comment: "Fermée depuis Mission Control." }, { fetch: f.fetch, token: TOKEN });
    expect(res).toEqual({ closed: true, alreadyClosed: false, merged: false });
    expect(f.calls.map((c) => `${c.method} ${c.url.replace("https://api.github.com", "")}`)).toEqual([
      "GET /repos/acme/site/pulls/7",
      "POST /repos/acme/site/issues/7/comments",
      "PATCH /repos/acme/site/pulls/7",
    ]);
    expect(f.calls[1].body).toEqual({ body: "Fermée depuis Mission Control." });
    expect(f.calls[2].body).toEqual({ state: "closed" });
  });

  it("déjà fermée : alreadyClosed, ni commentaire ni PATCH", async () => {
    const f = fakeFetch([{ status: 200, json: pr({ state: "closed" }) }]);
    expect(await closePullRequest("acme/site", 7, { comment: "x" }, { fetch: f.fetch, token: TOKEN })).toEqual({ closed: true, alreadyClosed: true, merged: false });
    expect(f.calls).toHaveLength(1);
  });

  it("fusionnée : merged, jamais fermée (ni commentaire ni PATCH)", async () => {
    const f = fakeFetch([{ status: 200, json: pr({ state: "closed", merged: true }) }]);
    expect(await closePullRequest("acme/site", 7, { comment: "x" }, { fetch: f.fetch, token: TOKEN })).toEqual({ closed: false, alreadyClosed: false, merged: true });
    expect(f.calls).toHaveLength(1);
  });

  it("un commentaire en échec n'empêche pas la fermeture", async () => {
    const f = fakeFetch([{ status: 200, json: pr() }, new Error("réseau"), { status: 200, json: {} }]);
    expect(await closePullRequest("acme/site", 7, { comment: "x" }, { fetch: f.fetch, token: TOKEN })).toEqual({ closed: true, alreadyClosed: false, merged: false });
    expect(f.calls[2].method).toBe("PATCH");
  });

  it("introuvable ou refus de GitHub : GithubIndisponible", async () => {
    await expect(closePullRequest("acme/site", 7, {}, { fetch: fakeFetch([{ status: 404 }]).fetch, token: TOKEN })).rejects.toThrow(/introuvable/);
    await expect(closePullRequest("acme/site", 7, {}, { fetch: fakeFetch([{ status: 200, json: pr() }, { status: 403, json: {} }]).fetch, token: TOKEN })).rejects.toThrow(/HTTP 403/);
  });
});

describe("checkPullRequestBranch", () => {
  const check = (response: Reply, branch = "claude/seo-7") =>
    checkPullRequestBranch("acme/site", 7, branch, { fetch: fakeFetch([response]).fetch, token: TOKEN });

  it("conforme : null", async () => {
    expect(await check({ status: 200, json: pr() })).toBeNull();
  });
  it("mauvaise branche", async () => {
    expect(await check({ status: 200, json: pr() }, "autre")).toContain("n'est pas celle de la pull request");
  });
  it("pull request fermée", async () => {
    expect(await check({ status: 200, json: pr({ state: "closed" }) })).toContain("n'est plus ouverte");
  });
  it("fork", async () => {
    expect(await check({ status: 200, json: pr({ head: { ref: "claude/seo-7", repo: { full_name: "intrus/site" } } }) })).toContain("fork");
  });
  it("inexistante", async () => {
    expect(await check({ status: 404 })).toContain("n'existe pas");
  });
  it("branche de tête identique à la cible", async () => {
    expect(await check({ status: 200, json: pr({ base: { ref: "claude/seo-7" } }) })).toContain("propre branche cible");
  });
});
