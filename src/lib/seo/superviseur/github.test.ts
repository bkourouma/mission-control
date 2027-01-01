import { describe, expect, it, vi } from "vitest";
import {
  checkPullRequestBranch,
  closePullRequest,
  createFilePullRequest,
  createRevertPullRequest,
  getDefaultBranch,
  getDefaultBranchHealth,
  isCommitInBranch,
  getMergeInfo,
  getPullRequest,
  getPullRequestLive,
  githubToken,
  GithubIndisponible,
  listWorkflowRuns,
  mergePullRequest,
  summarizeChecks,
  assertGithubApiUrl,
  findOpenPullRequestsByHeadPrefix,
} from "./github";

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

// ── Fonctions de l'autopilote ───────────────────────────────

type Route = [RegExp, Reply | ((call: Call) => Reply)];

/** Faux fetch à routes : « MÉTHODE /chemin?requête » comparé à chaque expression, dans l'ordre. */
function routedFetch(routes: Route[]) {
  const calls: Call[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const key = `${call.method} ${call.url.replace("https://api.github.com", "")}`;
    const hit = routes.find(([re]) => re.test(key));
    if (!hit) throw new Error(`route non prévue : ${key}`);
    const reply = typeof hit[1] === "function" ? hit[1](call) : hit[1];
    return { status: reply.status, json: async () => (reply.json === undefined ? Promise.reject(new Error("pas de corps")) : reply.json) } as unknown as Response;
  });
  return { fetch: impl as unknown as typeof fetch, calls, keys: () => calls.map((c) => `${c.method} ${c.url.replace("https://api.github.com", "")}`) };
}

const SHA = "a".repeat(40);
const livePr = (over: Record<string, unknown> = {}) => ({ ...pr(), draft: false, mergeable: true, head: { ref: "claude/seo-7", sha: SHA, repo: { full_name: "acme/site" } }, ...over });
const okRuns = { status: 200, json: { check_runs: [{ status: "completed", conclusion: "success" }] } };
const noStatuses = { status: 200, json: { state: "pending", statuses: [] } };
const okTree = { status: 200, json: { truncated: false, tree: [] } };
const treeRoute: Route = [/^GET \/repos\/acme\/site\/git\/trees\/[a]+\?recursive=1$/, okTree];
const oneFile = (n: number) => Array.from({ length: n }, (_, i) => ({ filename: `src/f${i}.ts` }));

describe("summarizeChecks", () => {
  const run = (status: string, conclusion: string | null) => ({ status, conclusion });
  it("aucune exécution ni statut : NONE", () => expect(summarizeChecks([], [])).toBe("NONE"));
  it("tout neutre ou ignoré, sans aucune réussite réelle : NONE (pas de fusion)", () => {
    expect(summarizeChecks([run("completed", "skipped"), run("completed", "neutral")], [])).toBe("NONE");
    expect(summarizeChecks([run("completed", "skipped")], [])).toBe("NONE");
  });
  it("réussi, neutre, ignoré : SUCCESS", () => {
    expect(summarizeChecks([run("completed", "success"), run("completed", "neutral"), run("completed", "skipped")], [{ state: "success" }])).toBe("SUCCESS");
  });
  it("en cours ou en attente : PENDING", () => {
    expect(summarizeChecks([run("in_progress", null)], [])).toBe("PENDING");
    expect(summarizeChecks([run("completed", "success")], [{ state: "pending" }])).toBe("PENDING");
  });
  it("échec, expiration, annulation, action requise : FAILURE, même si autre chose est en cours", () => {
    for (const c of ["failure", "timed_out", "cancelled", "action_required"]) expect(summarizeChecks([run("completed", c)], [])).toBe("FAILURE");
    expect(summarizeChecks([run("queued", null), run("completed", "failure")], [])).toBe("FAILURE");
    expect(summarizeChecks([], [{ state: "error" }])).toBe("FAILURE");
    expect(summarizeChecks([], [{ state: "failure" }])).toBe("FAILURE");
  });
});

describe("getPullRequestLive", () => {
  const routes = (extra: Route[] = []): Route[] => [
    ...extra,
    treeRoute,
    [/^GET \/repos\/acme\/site\/pulls\/7$/, { status: 200, json: livePr() }],
    [/^GET \/repos\/acme\/site\/commits\/[a]+\/check-runs/, okRuns],
    [/^GET \/repos\/acme\/site\/commits\/[a]+\/status/, noStatuses],
    [/^GET \/repos\/acme\/site\/pulls\/7\/reviews/, { status: 200, json: [] }],
    [/^GET \/repos\/acme\/site\/pulls\/7\/files\?per_page=100&page=1$/, { status: 200, json: oneFile(2) }],
  ];

  it("lit l'état, les contrôles et les fichiers", async () => {
    const f = routedFetch(routes());
    const live = await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN });
    expect(live).toEqual({ number: 7, state: "OPEN", draft: false, headSha: SHA, baseRef: "main", mergeable: true, checks: "SUCCESS", changesRequested: false, headRef: "claude/seo-7", headRepoFullName: "acme/site", files: ["src/f0.ts", "src/f1.ts"], specialFiles: [] });
    expect(f.calls.every((c) => c.headers.Authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("mergeable inconnu : null ; brouillon ; fusionnée", async () => {
    const f = routedFetch(routes([[/^GET \/repos\/acme\/site\/pulls\/7$/, { status: 200, json: livePr({ mergeable: null, draft: true }) }]]));
    expect(await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN })).toMatchObject({ mergeable: null, draft: true });
    const g = routedFetch(routes([[/^GET \/repos\/acme\/site\/pulls\/7$/, { status: 200, json: livePr({ state: "closed", merged_at: "2026-10-01T00:00:00Z" }) }]]));
    expect((await getPullRequestLive("acme/site", 7, { fetch: g.fetch, token: TOKEN }))?.state).toBe("MERGED");
  });

  it("pagine les fichiers par 100 et s'arrête à la première page incomplète", async () => {
    const f = routedFetch(
      routes([
        [/files\?per_page=100&page=1$/, { status: 200, json: oneFile(100) }],
        [/files\?per_page=100&page=2$/, { status: 200, json: oneFile(3) }],
      ]),
    );
    const live = await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN });
    expect(live?.files).toHaveLength(103);
    expect(f.keys().filter((k) => k.includes("/files"))).toHaveLength(2);
  });

  it("combine check-runs et statuts : un statut en échec donne FAILURE ; ni l'un ni l'autre donne NONE", async () => {
    const f = routedFetch(routes([[/commits\/[a]+\/status/, { status: 200, json: { state: "failure", statuses: [{ state: "failure" }] } }]]));
    expect((await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN }))?.checks).toBe("FAILURE");
    const g = routedFetch(routes([[/commits\/[a]+\/check-runs/, { status: 200, json: { check_runs: [] } }]]));
    expect((await getPullRequestLive("acme/site", 7, { fetch: g.fetch, token: TOKEN }))?.checks).toBe("NONE");
  });

  it("modifications demandées : le dernier avis de chaque relecteur compte", async () => {
    const reviews = (list: Array<[string, string]>): Route => [/pulls\/7\/reviews/, { status: 200, json: list.map(([login, state]) => ({ user: { login }, state })) }];
    const check = async (list: Array<[string, string]>) => (await getPullRequestLive("acme/site", 7, { fetch: routedFetch(routes([reviews(list)])).fetch, token: TOKEN }))?.changesRequested;
    expect(await check([["ana", "CHANGES_REQUESTED"]])).toBe(true);
    expect(await check([["ana", "CHANGES_REQUESTED"], ["ana", "APPROVED"]])).toBe(false);
    expect(await check([["ana", "APPROVED"], ["bob", "CHANGES_REQUESTED"]])).toBe(true);
    expect(await check([["ana", "CHANGES_REQUESTED"], ["ana", "COMMENTED"]])).toBe(true);
    expect(await check([["ana", "CHANGES_REQUESTED"], ["ana", "DISMISSED"]])).toBe(false);
  });

  it("404 : null ; sans jeton : GithubIndisponible sans réseau ; erreur de GitHub : GithubIndisponible", async () => {
    expect(await getPullRequestLive("acme/site", 7, { fetch: routedFetch([[/./, { status: 404 }]]).fetch, token: TOKEN })).toBeNull();
    const f = routedFetch([]);
    await expect(getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: null, tokenName: "GITHUB_MERGE_TOKEN" })).rejects.toThrow(/GITHUB_MERGE_TOKEN/);
    expect(f.calls).toHaveLength(0);
    await expect(getPullRequestLive("acme/site", 7, { fetch: routedFetch(routes([[/check-runs/, { status: 500 }]])).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
  });
});

describe("mergePullRequest", () => {
  const merge = (reply: Reply | Error, opts: { title?: string } = {}) => {
    const f = fakeFetch([reply]);
    return { f, run: () => mergePullRequest("acme/site", 7, { sha: SHA, method: "squash", ...opts }, { fetch: f.fetch, token: TOKEN }) };
  };

  it("fusion réussie : PUT épinglé sur le sha, en squash", async () => {
    const m = merge({ status: 200, json: { merged: true, sha: "b".repeat(40), message: "Pull Request successfully merged" } }, { title: "Titre" });
    expect(await m.run()).toEqual({ merged: true, commitSha: "b".repeat(40), message: "Pull Request successfully merged" });
    expect(m.f.calls[0]).toMatchObject({ method: "PUT", url: "https://api.github.com/repos/acme/site/pulls/7/merge", body: { sha: SHA, merge_method: "squash", commit_title: "Titre" } });
  });

  it("409 : commit de tête modifié (STALE_SHA)", async () => {
    expect(await merge({ status: 409, json: { message: "Head branch was modified. Review and try the merge again." } }).run()).toMatchObject({ merged: false, reason: "STALE_SHA", commitSha: null });
  });

  it("405 : le conflit se tranche en relisant mergeable côté GitHub, pas sur le texte", async () => {
    const with405 = (message: string, mergeable: boolean | null) => {
      const f = fakeFetch([{ status: 405, json: { message } }, { status: 200, json: pr({ mergeable }) }]);
      return mergePullRequest("acme/site", 7, { sha: SHA, method: "squash" }, { fetch: f.fetch, token: TOKEN });
    };
    expect(await with405("Pull Request is not mergeable", false)).toMatchObject({ merged: false, reason: "CONFLICT" });
    expect(await with405("Pull Request is not mergeable", true)).toMatchObject({ reason: "REFUSED" });
    expect(await with405("Base branch policy prevents the merge", null)).toMatchObject({ reason: "REFUSED" });
    // GitHub recalcule (mergeable nul) et le refus parle de conflit : incertain, jamais un refus définitif.
    await expect(with405("Merge conflict", null)).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(with405("Pull Request is not mergeable", null)).rejects.toBeInstanceOf(GithubIndisponible);
    expect(await with405("Base branch policy prevents the merge", true)).toMatchObject({ reason: "REFUSED" });
  });

  it("405 « Base branch was modified » : résultat incertain (GithubIndisponible), aucune relecture", async () => {
    const f = fakeFetch([{ status: 405, json: { message: "Base branch was modified. Review and try the merge again." } }]);
    await expect(mergePullRequest("acme/site", 7, { sha: SHA, method: "squash" }, { fetch: f.fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    expect(f.calls).toHaveLength(1);
  });

  it("autres refus (403, 404, 422) : REFUSED, sans lever", async () => {
    for (const status of [403, 404, 422]) expect(await merge({ status, json: { message: "non" } }).run()).toMatchObject({ merged: false, reason: "REFUSED", message: "non" });
  });

  it("200 avec merged: false : REFUSED", async () => {
    expect(await merge({ status: 200, json: { merged: false, message: "pas fusionnée" } }).run()).toMatchObject({ merged: false, reason: "REFUSED" });
  });

  it("5xx, 429, réponse illisible, erreur réseau, jeton absent : GithubIndisponible (résultat incertain)", async () => {
    await expect(merge({ status: 502 }).run()).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(merge({ status: 429, json: {} }).run()).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(merge({ status: 200, json: { autre: 1 } }).run()).rejects.toBeInstanceOf(GithubIndisponible);
    const net = await merge(new Error(`coupé Authorization: Bearer ${TOKEN}`)).run().catch((e: unknown) => e as Error);
    expect(net).toBeInstanceOf(GithubIndisponible);
    expect((net as Error).message).not.toContain("SECRETSECRET");
    const f = fakeFetch([]);
    await expect(mergePullRequest("acme/site", 7, { sha: SHA, method: "squash" }, { fetch: f.fetch, token: null })).rejects.toBeInstanceOf(GithubIndisponible);
    expect(f.calls).toHaveLength(0);
  });

  it("le jeton ne figure jamais dans le message d'un refus renvoyé par GitHub", async () => {
    const res = await merge({ status: 403, json: { message: `refusé pour ${TOKEN}` } }).run();
    expect(res.message).not.toContain("SECRETSECRET");
  });

  it("empreinte invalide : refusée avant tout appel", async () => {
    const f = fakeFetch([]);
    await expect(mergePullRequest("acme/site", 7, { sha: "x; rm", method: "squash" }, { fetch: f.fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    expect(f.calls).toHaveLength(0);
  });
});

describe("getMergeInfo", () => {
  it("fusionnée : commit et date", async () => {
    const f = fakeFetch([{ status: 200, json: pr({ state: "closed", merged: true, merged_at: "2026-10-01T10:00:00Z", merge_commit_sha: "c".repeat(40) }) }]);
    expect(await getMergeInfo("acme/site", 7, { fetch: f.fetch, token: TOKEN })).toEqual({ merged: true, commitSha: "c".repeat(40), mergedAt: new Date("2026-10-01T10:00:00Z") });
  });
  it("non fusionnée : merged faux, pas de commit (même si GitHub donne un commit de test de fusion)", async () => {
    const f = fakeFetch([{ status: 200, json: pr({ merged: false, merge_commit_sha: "d".repeat(40) }) }]);
    expect(await getMergeInfo("acme/site", 7, { fetch: f.fetch, token: TOKEN })).toEqual({ merged: false, commitSha: null, mergedAt: null });
  });
  it("introuvable : GithubIndisponible", async () => {
    await expect(getMergeInfo("acme/site", 7, { fetch: fakeFetch([{ status: 404 }]).fetch, token: TOKEN })).rejects.toThrow(/introuvable/);
  });
});

describe("isCommitInBranch", () => {
  const sha = "a".repeat(40);
  const ask = (res: { status: number; json?: unknown }, over: Partial<{ sha: string; branch: string }> = {}) => {
    const f = fakeFetch([res]);
    return { f, answer: isCommitInBranch("acme/site", { sha, branch: "claude/integration", ...over }, { fetch: f.fetch, token: TOKEN }) };
  };
  it("contenu si la branche est au même point ou en avance ; sinon, ou branche disparue : non", async () => {
    for (const [status, expected] of [["ahead", true], ["identical", true], ["behind", false], ["diverged", false]] as const) {
      expect(await ask({ status: 200, json: { status } }).answer, status).toBe(expected);
    }
    expect(await ask({ status: 404 }).answer).toBe(false);
  });
  it("réponse illisible ou commit invalide : GithubIndisponible, jamais « oui »", async () => {
    await expect(ask({ status: 500 }).answer).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(ask({ status: 200, json: {} }).answer).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(ask({ status: 200, json: { status: "ahead" } }, { sha: "master" }).answer).rejects.toBeInstanceOf(GithubIndisponible);
  });
});

describe("getDefaultBranch et listWorkflowRuns", () => {
  it("lit la branche par défaut", async () => {
    expect(await getDefaultBranch("acme/site", { fetch: fakeFetch([{ status: 200, json: { default_branch: "master" } }]).fetch, token: TOKEN })).toBe("master");
    await expect(getDefaultBranch("acme/site", { fetch: fakeFetch([{ status: 404 }]).fetch, token: TOKEN })).rejects.toThrow(/introuvable/);
    await expect(getDefaultBranch("acme/site", { fetch: fakeFetch([{ status: 200, json: {} }]).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
  });

  it("traduit les exécutions de workflow", async () => {
    const f = fakeFetch([
      {
        status: 200,
        json: {
          workflow_runs: [
            { id: 1, name: "Déploiement", path: ".github/workflows/deploy.yml", status: "completed", conclusion: "success", html_url: "https://github.com/acme/site/actions/runs/1" },
            { id: 2, name: "CI", status: "completed", conclusion: "timed_out", html_url: "u2" },
            { id: 3, name: "CI", status: "completed", conclusion: "cancelled", html_url: "u3" },
            { id: 4, name: "CI", status: "completed", conclusion: "skipped", html_url: "u4" },
            { id: 5, name: "CI", status: "in_progress", conclusion: null, html_url: "u5" },
            { id: 6, name: "CI", status: "queued", conclusion: null, html_url: "u6" },
            { name: "sans identifiant" },
          ],
        },
      },
    ]);
    const runs = await listWorkflowRuns("acme/site", { sha: SHA, branch: "main" }, { fetch: f.fetch, token: TOKEN });
    expect(f.calls[0].url).toContain(`/repos/acme/site/actions/runs?head_sha=${SHA}&branch=main`);
    expect(runs.map((r) => [r.id, r.status, r.conclusion])).toEqual([
      [1, "COMPLETED", "SUCCESS"],
      [2, "COMPLETED", "FAILURE"],
      [3, "COMPLETED", "CANCELLED"],
      [4, "COMPLETED", "OTHER"],
      [5, "IN_PROGRESS", null],
      [6, "QUEUED", null],
    ]);
    expect(runs[0]).toMatchObject({ name: "Déploiement", path: ".github/workflows/deploy.yml", url: "https://github.com/acme/site/actions/runs/1" });
    expect(runs[1]).not.toHaveProperty("path");
  });
});

describe("getDefaultBranchHealth", () => {
  const NOW = new Date("2026-10-31T12:00:00Z");
  const run = (id: number, workflow: number, conclusion: string | null, created: string, status = "completed") => ({
    id,
    workflow_id: workflow,
    name: `Workflow ${workflow}`,
    status,
    conclusion,
    created_at: created,
    html_url: "u",
  });
  const health = (runs: unknown[]) => {
    const f = routedFetch([
      [/^GET \/repos\/acme\/site$/, { status: 200, json: { default_branch: "master" } }],
      [/^GET \/repos\/acme\/site\/actions\/runs\?branch=master&per_page=50$/, { status: 200, json: { workflow_runs: runs } }],
    ]);
    return getDefaultBranchHealth("acme/site", { fetch: f.fetch, token: TOKEN }, NOW);
  };

  it("sain : les derniers passages réussissent", async () => {
    expect((await health([run(2, 1, "success", "2026-10-30T10:00:00Z"), run(1, 1, "failure", "2026-10-29T10:00:00Z")])).healthy).toBe(true);
  });
  it("malsain : le dernier passage terminé d'un workflow est en échec, son nom figure dans le détail", async () => {
    const res = await health([run(2, 1, "failure", "2026-10-30T10:00:00Z"), run(1, 1, "success", "2026-10-29T10:00:00Z"), run(3, 2, "success", "2026-10-30T10:00:00Z")]);
    expect(res.healthy).toBe(false);
    expect(res.detail).toContain("Workflow 1");
    expect(res.detail).toContain("master");
  });
  it("un passage en cours ne remplace pas le dernier passage terminé ; un échec vieux de plus de 14 jours est ignoré", async () => {
    expect((await health([run(5, 1, null, "2026-10-31T11:00:00Z", "in_progress"), run(4, 1, "failure", "2026-10-30T10:00:00Z")])).healthy).toBe(false);
    expect((await health([run(4, 1, "failure", "2026-10-01T10:00:00Z")])).healthy).toBe(true);
  });
  it("aucune exécution : sain", async () => {
    expect((await health([])).healthy).toBe(true);
  });
});

describe("createRevertPullRequest", () => {
  const routes = (graph: Reply, extra: Route[] = []): Route[] => [
    ...extra,
    [/^GET \/repos\/acme\/site\/pulls\/7$/, { status: 200, json: { ...pr(), node_id: "PR_node7" } }],
    [/^POST \/graphql$/, graph],
  ];

  it("envoie la mutation avec l'identifiant de nœud et renvoie numéro, adresse, commit de tête", async () => {
    const f = routedFetch(routes({ status: 200, json: { data: { revertPullRequest: { revertPullRequest: { number: 12, url: "https://github.com/acme/site/pull/12", headRefOid: SHA } } } } }));
    const res = await createRevertPullRequest("acme/site", 7, { title: "Revert", body: "Corps" }, { fetch: f.fetch, token: TOKEN });
    expect(res).toEqual({ number: 12, url: "https://github.com/acme/site/pull/12", headSha: SHA });
    const gql = f.calls.find((c) => c.url === "https://api.github.com/graphql");
    expect(gql?.method).toBe("POST");
    expect(JSON.stringify(gql?.body)).toContain("revertPullRequest");
    expect((gql?.body as { variables: { input: unknown } }).variables.input).toEqual({ pullRequestId: "PR_node7", title: "Revert", body: "Corps" });
    expect(gql?.headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("commit de tête absent de la réponse : relit la pull request de retour arrière", async () => {
    const f = routedFetch(
      routes({ status: 200, json: { data: { revertPullRequest: { revertPullRequest: { number: 12, url: "u" } } } } }, [
        [/^GET \/repos\/acme\/site\/pulls\/12$/, { status: 200, json: livePr({ number: 12, head: { sha: "e".repeat(40), ref: "revert-7" } }) }],
      ]),
    );
    expect((await createRevertPullRequest("acme/site", 7, { title: "t", body: "b" }, { fetch: f.fetch, token: TOKEN })).headSha).toBe("e".repeat(40));
  });

  it("erreurs GraphQL : GithubIndisponible, message masqué", async () => {
    const f = routedFetch(routes({ status: 200, json: { errors: [{ message: `Merge conflict avec ${TOKEN}` }] } }));
    const err = await createRevertPullRequest("acme/site", 7, { title: "t", body: "b" }, { fetch: f.fetch, token: TOKEN }).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(GithubIndisponible);
    expect((err as Error).message).toContain("Merge conflict");
    expect((err as Error).message).not.toContain("SECRETSECRET");
  });

  it("HTTP d'erreur, pull request introuvable, réponse sans numéro : GithubIndisponible", async () => {
    await expect(createRevertPullRequest("acme/site", 7, { title: "t", body: "b" }, { fetch: routedFetch(routes({ status: 502 })).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(createRevertPullRequest("acme/site", 7, { title: "t", body: "b" }, { fetch: routedFetch(routes({ status: 200, json: { data: null } })).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(createRevertPullRequest("acme/site", 7, { title: "t", body: "b" }, { fetch: fakeFetch([{ status: 404 }]).fetch, token: TOKEN })).rejects.toThrow(/introuvable/);
  });
});

describe("createFilePullRequest", () => {
  const PATH = "docs/seo/rapports/2026-10-31-etat-des-lieux.md";
  const CONTENT = "# État des lieux\n";
  const opts = { branch: "claude/etat-des-lieux-2026-10-31", path: PATH, content: CONTENT, title: "État des lieux du 31/10", body: "Corps" };
  const B64 = Buffer.from(CONTENT, "utf8").toString("base64");
  const base: Route[] = [
    [/^GET \/repos\/acme\/site$/, { status: 200, json: { default_branch: "master" } }],
    [/^GET \/repos\/acme\/site\/git\/ref\/heads\/master$/, { status: 200, json: { object: { sha: SHA } } }],
  ];

  it("crée la branche, le fichier (base64, message = titre) puis la pull request", async () => {
    const f = routedFetch([
      ...base,
      [/^GET \/repos\/acme\/site\/git\/ref\/heads\/claude\/etat-des-lieux-2026-10-31$/, { status: 404 }],
      [/^POST \/repos\/acme\/site\/git\/refs$/, { status: 201, json: {} }],
      [/^GET \/repos\/acme\/site\/contents\/docs\/seo\/rapports\/.+\?ref=/, { status: 404 }],
      [/^PUT \/repos\/acme\/site\/contents\//, { status: 201, json: {} }],
      [/^GET \/repos\/acme\/site\/pulls\?/, { status: 200, json: [] }],
      [/^POST \/repos\/acme\/site\/pulls$/, { status: 201, json: { number: 21, html_url: "https://github.com/acme/site/pull/21" } }],
    ]);
    const res = await createFilePullRequest("acme/site", opts, { fetch: f.fetch, token: TOKEN });
    expect(res).toEqual({ number: 21, url: "https://github.com/acme/site/pull/21" });
    const byKey = (re: RegExp) => f.calls.find((c) => re.test(`${c.method} ${c.url}`));
    expect(byKey(/^POST .*git\/refs$/)?.body).toEqual({ ref: "refs/heads/claude/etat-des-lieux-2026-10-31", sha: SHA });
    expect(byKey(/^PUT /)?.body).toEqual({ message: "État des lieux du 31/10", content: B64, branch: opts.branch });
    expect(byKey(/^POST .*\/pulls$/)?.body).toEqual({ title: "État des lieux du 31/10", head: opts.branch, base: "master", body: "Corps" });
    // Jamais de poussée sur la branche par défaut.
    expect(f.calls.some((c) => c.method !== "GET" && /heads\/master/.test(c.url))).toBe(false);
  });

  it("idempotent : branche existante réutilisée, fichier remplacé (sha de l'ancienne version), pull request existante renvoyée sans doublon", async () => {
    const f = routedFetch([
      ...base,
      [/^GET \/repos\/acme\/site\/git\/ref\/heads\/claude\//, { status: 200, json: { object: { sha: "f".repeat(40) } } }],
      [/^GET \/repos\/acme\/site\/contents\/.+\?ref=/, { status: 200, json: { sha: "oldsha", content: Buffer.from("ancien").toString("base64") } }],
      [/^PUT \/repos\/acme\/site\/contents\//, { status: 200, json: {} }],
      [/^GET \/repos\/acme\/site\/pulls\?/, { status: 200, json: [{ number: 21, html_url: "https://github.com/acme/site/pull/21" }] }],
      [/^GET \/repos\/acme\/site\/pulls\/21\/files/, { status: 200, json: [{ filename: PATH }] }],
    ]);
    const res = await createFilePullRequest("acme/site", opts, { fetch: f.fetch, token: TOKEN });
    expect(res).toEqual({ number: 21, url: "https://github.com/acme/site/pull/21" });
    expect(f.calls.find((c) => c.method === "PUT")?.body).toMatchObject({ sha: "oldsha", content: B64 });
    expect(f.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("fichier déjà identique sur la branche : aucune écriture", async () => {
    const f = routedFetch([
      ...base,
      [/^GET \/repos\/acme\/site\/git\/ref\/heads\/claude\//, { status: 200, json: {} }],
      [/^GET \/repos\/acme\/site\/contents\/.+\?ref=/, { status: 200, json: { sha: "s", content: `${B64.slice(0, 10)}\n${B64.slice(10)}` } }],
      [/^GET \/repos\/acme\/site\/pulls\?/, { status: 200, json: [{ number: 5, html_url: "u5" }] }],
      [/^GET \/repos\/acme\/site\/pulls\/5\/files/, { status: 200, json: [{ filename: PATH }] }],
    ]);
    expect(await createFilePullRequest("acme/site", opts, { fetch: f.fetch, token: TOKEN })).toEqual({ number: 5, url: "u5" });
    expect(f.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("course sur l'ouverture (422) : renvoie la pull request trouvée ensuite", async () => {
    let listed = 0;
    const f = routedFetch([
      ...base,
      [/^GET \/repos\/acme\/site\/git\/ref\/heads\/claude\//, { status: 200, json: {} }],
      [/^GET \/repos\/acme\/site\/contents\/.+\?ref=/, { status: 404 }],
      [/^PUT \/repos\/acme\/site\/contents\//, { status: 201, json: {} }],
      [/^GET \/repos\/acme\/site\/pulls\?/, () => (listed++ === 0 ? { status: 200, json: [] } : { status: 200, json: [{ number: 8, html_url: "u8" }] })],
      [/^POST \/repos\/acme\/site\/pulls$/, { status: 422, json: { message: "A pull request already exists" } }],
    ]);
    expect(await createFilePullRequest("acme/site", opts, { fetch: f.fetch, token: TOKEN })).toEqual({ number: 8, url: "u8" });
  });

  it("refuse une branche hors « claude/ » et un chemin hors docs/seo/rapports/ ou contenant « .. », sans aucun appel", async () => {
    const f = routedFetch([]);
    const deps = { fetch: f.fetch, token: TOKEN };
    await expect(createFilePullRequest("acme/site", { ...opts, branch: "feature/x" }, deps)).rejects.toThrow(/claude\//);
    await expect(createFilePullRequest("acme/site", { ...opts, branch: "claude/" }, deps)).rejects.toThrow(/claude\//);
    await expect(createFilePullRequest("acme/site", { ...opts, branch: "claude/seo-7" }, deps)).rejects.toThrow(/etat-des-lieux/);
    await expect(createFilePullRequest("acme/site", { ...opts, branch: "claude/etat-des-lieux-" }, deps)).rejects.toThrow(/etat-des-lieux/);
    await expect(createFilePullRequest("acme/site", { ...opts, branch: "claude/../master" }, deps)).rejects.toThrow(/claude\//);
    for (const path of ["src/index.ts", "docs/seo/rapports/../../.env", "docs/seo/rapports", "docs/seo/rapports/", "/docs/seo/rapports/x.md", "docs/seo/rapports/a\\b.md", ".github/workflows/x.yml", "docs/seo/rapportsx/a.md"]) {
      await expect(createFilePullRequest("acme/site", { ...opts, path }, deps)).rejects.toBeInstanceOf(GithubIndisponible);
    }
    expect(f.calls).toHaveLength(0);
  });

  it("refus de GitHub à la création de la branche ou du fichier : GithubIndisponible", async () => {
    const f = routedFetch([...base, [/^GET .*git\/ref\/heads\/claude\//, { status: 404 }], [/^POST .*git\/refs$/, { status: 403, json: {} }]]);
    await expect(createFilePullRequest("acme/site", opts, { fetch: f.fetch, token: TOKEN })).rejects.toThrow(/création de la branche/);
    const g = routedFetch([...base, [/^GET .*git\/ref\/heads\/claude\//, { status: 200, json: {} }], [/^GET .*contents/, { status: 404 }], [/^PUT /, { status: 403, json: {} }]]);
    await expect(createFilePullRequest("acme/site", opts, { fetch: g.fetch, token: TOKEN })).rejects.toThrow(/enregistrement du fichier/);
  });
});

describe("jeton de fusion", () => {
  it("un jeton absent dit quelle variable manque (tokenName)", async () => {
    await expect(getDefaultBranch("acme/site", { token: null, tokenName: "GITHUB_MERGE_TOKEN", fetch: fakeFetch([]).fetch })).rejects.toThrow(/GITHUB_MERGE_TOKEN/);
    await expect(getDefaultBranch("acme/site", { token: null, fetch: fakeFetch([]).fetch })).rejects.toThrow(/GITHUB_TOKEN/);
  });
});

describe("liste des fichiers : renommages et troncature", () => {
  const routes = (prOver: Record<string, unknown>, files: Route[]): Route[] => [
    ...files,
    treeRoute,
    [/^GET \/repos\/acme\/site\/pulls\/7$/, { status: 200, json: livePr(prOver) }],
    [/^GET \/repos\/acme\/site\/commits\/[a]+\/check-runs/, okRuns],
    [/^GET \/repos\/acme\/site\/commits\/[a]+\/status/, noStatuses],
    [/^GET \/repos\/acme\/site\/pulls\/7\/reviews/, { status: 200, json: [] }],
  ];

  it("un renommage porte l'ancien chemin (previousPath)", async () => {
    const f = routedFetch(
      routes({ changed_files: 2 }, [
        [/files\?per_page=100&page=1$/, { status: 200, json: [{ filename: "src/libre.ts", previous_filename: ".env.production", status: "renamed" }, { filename: "src/b.ts" }] }],
      ]),
    );
    const live = await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN });
    expect(live?.files).toEqual([{ path: "src/libre.ts", previousPath: ".env.production" }, "src/b.ts"]);
    expect(live?.filesTruncated).toBeUndefined();
  });

  it("moins de fichiers lus que changed_files : filesTruncated", async () => {
    const f = routedFetch(routes({ changed_files: 5 }, [[/files\?per_page=100&page=1$/, { status: 200, json: oneFile(2) }]]));
    expect((await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN }))?.filesTruncated).toBe(true);
  });

  it("plus de 3000 fichiers : plafond de pages atteint sur une page pleine, filesTruncated", async () => {
    const f = routedFetch(routes({ changed_files: 3200 }, [[/files\?per_page=100&page=\d+$/, { status: 200, json: oneFile(100) }]]));
    const live = await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN });
    expect(live?.filesTruncated).toBe(true);
    expect(live?.files).toHaveLength(3000);
    expect(f.keys().filter((k) => k.includes("/files"))).toHaveLength(30);
  });
});

describe("liens symboliques et sous-modules", () => {
  const filesRoute: Route = [
    /files\?per_page=100&page=1$/,
    { status: 200, json: [{ filename: "src/a.ts" }, { filename: "src/lien", previous_filename: "src/ancien", status: "renamed" }, { filename: "vendor/mod" }] },
  ];
  const routes = (tree: Reply, prOver: Record<string, unknown> = {}, repoPattern = "acme\\/site"): Route[] => [
    filesRoute,
    [new RegExp(`^GET \\/repos\\/${repoPattern}\\/git\\/trees\\/[a]+\\?recursive=1$`), tree],
    [/^GET \/repos\/acme\/site\/pulls\/7$/, { status: 200, json: livePr(prOver) }],
    [/^GET \/repos\/acme\/site\/commits\/[a]+\/check-runs/, okRuns],
    [/^GET \/repos\/acme\/site\/commits\/[a]+\/status/, noStatuses],
    [/^GET \/repos\/acme\/site\/pulls\/7\/reviews/, { status: 200, json: [] }],
  ];
  const entry = (path: string, mode: string) => ({ path, mode, type: mode === "160000" ? "commit" : "blob", sha: "b".repeat(40) });
  const read = (tree: Reply, prOver?: Record<string, unknown>, repoPattern?: string) =>
    getPullRequestLive("acme/site", 7, { fetch: routedFetch(routes(tree, { changed_files: 3, ...prOver }, repoPattern)).fetch, token: TOKEN });

  it("fichiers normaux (100644, 100755) : aucun fichier spécial", async () => {
    const live = await read({ status: 200, json: { truncated: false, tree: [entry("src/a.ts", "100644"), entry("src/lien", "100755"), entry("vendor/mod", "100644")] } });
    expect(live?.specialFiles).toEqual([]);
    expect(live?.filesTruncated).toBeUndefined();
  });

  it("lien symbolique (120000) et sous-module (160000) : listés, y compris à l'ancien chemin d'un renommage", async () => {
    const live = await read({ status: 200, json: { truncated: false, tree: [entry("src/a.ts", "100644"), entry("src/lien", "120000"), entry("vendor/mod", "160000"), entry("autre/lien", "120000")] } });
    expect(live?.specialFiles).toEqual(["src/lien", "vendor/mod"]);
    const ancien = await read({ status: 200, json: { truncated: false, tree: [entry("src/ancien", "120000")] } });
    expect(ancien?.specialFiles).toEqual(["src/ancien"]);
  });

  it("arbre tronqué : liste déclarée tronquée (refus par les contrôles existants)", async () => {
    const live = await read({ status: 200, json: { truncated: true, tree: [entry("src/a.ts", "100644")] } });
    expect(live?.filesTruncated).toBe(true);
    expect(live?.specialFiles).toEqual([]);
  });

  it("erreur de l'API arbre (403, 404, corps illisible) : liste déclarée tronquée, jamais saine", async () => {
    expect((await read({ status: 403, json: {} }))?.filesTruncated).toBe(true);
    expect((await read({ status: 404, json: {} }))?.filesTruncated).toBe(true);
    expect((await read({ status: 200, json: { truncated: false } }))?.filesTruncated).toBe(true);
  });

  it("fichier supprimé par la PR (statut « removed ») : listé dans removedFiles ; absent sinon", async () => {
    const tree: Reply = { status: 200, json: { truncated: false, tree: [] } };
    const withStatus = routes(tree, { changed_files: 2 }).map((r): Route => (r[0] === filesRoute[0] ? [filesRoute[0], { status: 200, json: [{ filename: "docs/a.md", status: "removed" }, { filename: "src/b.ts", status: "added" }] }] : r));
    const live = await getPullRequestLive("acme/site", 7, { fetch: routedFetch(withStatus).fetch, token: TOKEN });
    expect(live?.removedFiles).toEqual(["docs/a.md"]);
    expect((await read({ status: 200, json: { truncated: false, tree: [] } }))?.removedFiles).toBeUndefined();
  });

  it("fork : l'arbre est lu dans le dépôt de tête", async () => {
    const head = { ref: "claude/x", sha: SHA, repo: { full_name: "intrus/site" } };
    const live = await read({ status: 200, json: { truncated: false, tree: [entry("vendor/mod", "160000")] } }, { head }, "intrus\\/site");
    expect(live?.specialFiles).toEqual(["vendor/mod"]);
  });
});

describe("getPullRequestLive : provenance", () => {
  it("branche de tête et dépôt de tête (fork) sont renvoyés", async () => {
    const f = routedFetch([
      [/^GET \/repos\/acme\/site\/pulls\/7$/, { status: 200, json: livePr({ head: { ref: "feature/x", sha: SHA, repo: { full_name: "intrus/site" } } }) }],
      [/check-runs/, okRuns],
      [/commits\/[a]+\/status/, noStatuses],
      [/reviews/, { status: 200, json: [] }],
      [/files/, { status: 200, json: [] }],
      [/git\/trees\//, okTree],
    ]);
    expect(await getPullRequestLive("acme/site", 7, { fetch: f.fetch, token: TOKEN })).toMatchObject({ headRef: "feature/x", headRepoFullName: "intrus/site" });
  });
});

describe("jeton uniquement vers api.github.com", () => {
  it("assertGithubApiUrl refuse toute autre adresse", () => {
    expect(() => assertGithubApiUrl("https://api.github.com/graphql")).not.toThrow();
    for (const url of ["https://evil.example/x", "https://api.github.com.evil.example/x", "http://api.github.com/x", "https://github.com/x", "https://api.github.com"]) {
      expect(() => assertGithubApiUrl(url)).toThrow(GithubIndisponible);
    }
  });

  it("chaque appel va à api.github.com, sans suivre les redirections", async () => {
    const f = fakeFetch([{ status: 200, json: { default_branch: "main" } }]);
    await getDefaultBranch("acme/site", { fetch: f.fetch, token: TOKEN });
    expect(f.calls[0].url.startsWith("https://api.github.com/")).toBe(true);
    const init = (f.fetch as unknown as { mock: { calls: Array<[unknown, RequestInit]> } }).mock.calls[0][1];
    expect(init.redirect).toBe("manual");
  });
});

describe("findOpenPullRequestsByHeadPrefix", () => {
  const item = (number: number, ref: string, repo = "acme/site") => ({ number, html_url: `https://github.com/acme/site/pull/${number}`, head: { ref, sha: SHA, repo: { full_name: repo } } });

  it("filtre sur le préfixe, écarte les forks, pagine par 100", async () => {
    const page1 = [item(1, "revert-7-abc"), item(2, "claude/seo-1"), item(3, "revert-9-x", "intrus/site"), ...Array.from({ length: 97 }, (_, i) => item(100 + i, "autre"))];
    const f = routedFetch([
      [/^GET \/repos\/acme\/site\/pulls\?state=open&per_page=100&page=1$/, { status: 200, json: page1 }],
      [/^GET \/repos\/acme\/site\/pulls\?state=open&per_page=100&page=2$/, { status: 200, json: [item(4, "revert-7-def"), item(5, "REVERT-7-x")] }],
    ]);
    const res = await findOpenPullRequestsByHeadPrefix("acme/site", "revert-7-", { fetch: f.fetch, token: TOKEN });
    expect(res.map((r) => r.number)).toEqual([1, 4]);
    expect(res[0]).toEqual({ number: 1, url: "https://github.com/acme/site/pull/1", headRef: "revert-7-abc", headSha: SHA });
    expect(f.calls).toHaveLength(2);
  });

  it("erreur de GitHub, jeton absent, préfixe vide : GithubIndisponible", async () => {
    await expect(findOpenPullRequestsByHeadPrefix("acme/site", "revert-", { fetch: fakeFetch([{ status: 500 }]).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(findOpenPullRequestsByHeadPrefix("acme/site", "revert-", { fetch: fakeFetch([]).fetch, token: null })).rejects.toBeInstanceOf(GithubIndisponible);
    await expect(findOpenPullRequestsByHeadPrefix("acme/site", "", { fetch: fakeFetch([]).fetch, token: TOKEN })).rejects.toBeInstanceOf(GithubIndisponible);
  });
});

describe("createFilePullRequest : pull request déjà ouverte", () => {
  it("refuse de réutiliser une pull request qui touche d'autres fichiers", async () => {
    const f = routedFetch([
      [/^GET \/repos\/acme\/site$/, { status: 200, json: { default_branch: "master" } }],
      [/^GET \/repos\/acme\/site\/git\/ref\/heads\/claude\//, { status: 200, json: {} }],
      [/^GET \/repos\/acme\/site\/contents\/.+\?ref=/, { status: 404 }],
      [/^PUT \/repos\/acme\/site\/contents\//, { status: 201, json: {} }],
      [/^GET \/repos\/acme\/site\/pulls\?/, { status: 200, json: [{ number: 9, html_url: "u9" }] }],
      [/^GET \/repos\/acme\/site\/pulls\/9\/files/, { status: 200, json: [{ filename: "docs/seo/rapports/2026-10-31-etat-des-lieux.md" }, { filename: "src/app/page.tsx" }] }],
    ]);
    await expect(
      createFilePullRequest("acme/site", { branch: "claude/etat-des-lieux-2026-10-31", path: "docs/seo/rapports/2026-10-31-etat-des-lieux.md", content: "x", title: "t", body: "b" }, { fetch: f.fetch, token: TOKEN }),
    ).rejects.toThrow(/d'autres fichiers/);
  });
});
