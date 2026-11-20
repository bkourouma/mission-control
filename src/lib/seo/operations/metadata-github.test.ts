import { describe, expect, it, vi } from "vitest";
import { createHtmlLanguagePullRequest, createControlledPagePullRequest } from "../superviseur/github";

const sha = "a".repeat(40);
const blob = "b".repeat(40);
const original = "<!doctype html><html><body>Texte métier</body></html>";
function github(current = original, source = original) {
  const writes: {
    method: string;
    path: string;
    body: Record<string, unknown>;
  }[] = [];
  const fetch = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : {};
      if (method !== "GET") writes.push({ method, path, body });
      let json: unknown;
      let status = 200;
      if (path.endsWith("/git/ref/heads/main")) json = { object: { sha } };
      else if (path.endsWith("/contents/public/index.html") || path.endsWith("/contents/src/app/page.tsx")) {
        if (method === "PUT") {
          status = 201;
          json = {};
        } else {
          const content =
            new URL(String(url)).searchParams.get("ref") === sha
              ? source
              : current;
          json = {
            type: "file",
            size: content.length,
            sha: content === source ? blob : "c".repeat(40),
            content: Buffer.from(content).toString("base64"),
          };
        }
      } else if (path.endsWith("/git/refs")) {
        status = 201;
        json = {};
      } else if (path.endsWith("/pulls")) {
        if (method === "POST") {
          status = 201;
          json = { number: 9 };
        } else json = [];
      } else if (path === "/repos/acme/site") json = { default_branch: "main" };
      else throw new Error(`Unexpected request ${method} ${path}`);
      return { status, json: async () => json } as Response;
    },
  );
  return {
    deps: {
      token: "unit-test-token",
      fetch: fetch as unknown as typeof globalThis.fetch,
    },
    writes,
  };
}

describe("static metadata pull request boundary", () => {
  it("rechecks authorization before creating a branch and refuses concurrent source changes", async () => {
    const mock = github();
    const input = { branch: "claude/seo-safe-r1", path: "src/app/page.tsx", baseSha: sha, transform: (s: string) => s + "\n// bounded change", beforeWrite: async () => { throw new Error("Capacité révoquée"); }, reason: "métadonnée prouvée" };
    await expect(createControlledPagePullRequest("acme/site", input, mock.deps)).rejects.toThrow("révoquée");
    expect(mock.writes).toEqual([]);
    const concurrent = github("content changed concurrently");
    await expect(createControlledPagePullRequest("acme/site", { ...input, beforeWrite: async () => {} }, concurrent.deps)).rejects.toThrow("changé");
    expect(concurrent.writes.some((w) => w.method === "PUT")).toBe(false);
  });
  it("submits a bounded Next.js correction for CI/review using the original blob SHA", async () => {
    const mock = github();
    const check = vi.fn(async () => {});
    const pr = await createControlledPagePullRequest("acme/site", { branch: "claude/seo-safe-r1", path: "src/app/page.tsx", baseSha: sha, transform: (s) => s + "\n// bounded change", beforeWrite: check, reason: "métadonnée prouvée" }, mock.deps);
    expect(pr?.number).toBe(9);
    expect(check).toHaveBeenCalledTimes(3);
    expect(mock.writes.find((w) => w.method === "PUT")?.body).toMatchObject({ sha: blob, branch: "claude/seo-safe-r1" });
    expect(mock.writes.find((w) => w.path.endsWith("/pulls"))?.body).toMatchObject({ base: "main" });
  });
  it("writes only the expected file SHA on its isolated branch and preserves the business text", async () => {
    const mock = github();
    const result = await createHtmlLanguagePullRequest(
      "acme/site",
      {
        branch: "claude/seo-lang-r1",
        paths: ["public/index.html"],
        language: "fr",
      },
      mock.deps,
    );
    expect(result?.number).toBe(9);
    const put = mock.writes.find((w) => w.method === "PUT")!;
    expect(put.body.sha).toBe(blob);
    expect(put.body.branch).toBe("claude/seo-lang-r1");
    expect(Buffer.from(String(put.body.content), "base64").toString()).toBe(
      '<!doctype html><html lang="fr"><body>Texte métier</body></html>',
    );
    expect(mock.writes.find((w) => w.path.endsWith("/pulls"))?.body.base).toBe(
      "main",
    );
  });
  it("refuses changed source files and templates before writing their content", async () => {
    const changed = github(
      "<!doctype html><html><body>Concurrent change</body></html>",
    );
    await expect(
      createHtmlLanguagePullRequest(
        "acme/site",
        {
          branch: "claude/seo-lang-r1",
          paths: ["public/index.html"],
          language: "fr",
        },
        changed.deps,
      ),
    ).rejects.toThrow("changé");
    expect(changed.writes.some((w) => w.method === "PUT")).toBe(false);
    const template = github(
      "<html>{{business}}</html>",
      "<html>{{business}}</html>",
    );
    expect(
      await createHtmlLanguagePullRequest(
        "acme/site",
        {
          branch: "claude/seo-lang-r1",
          paths: ["public/index.html"],
          language: "fr",
        },
        template.deps,
      ),
    ).toBeNull();
    expect(template.writes).toEqual([]);
  });
});
