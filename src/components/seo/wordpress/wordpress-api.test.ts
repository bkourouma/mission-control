import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteConnection,
  getConnection,
  getPublishState,
  getTerms,
  publishDocument,
  saveConnection,
  testConnection,
  WordPressApiError,
} from "./wordpress-api";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function stub(res: () => Response) {
  const fn = vi.fn(async (...args: [string, RequestInit?]) => (args.length ? res() : res()));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("client WordPress", () => {
  it("getConnection / getTerms / getPublishState : chemins encodés, GET", async () => {
    const f = stub(() => json({}));
    await getConnection("a/b");
    await getTerms("s 1");
    await getPublishState("s1", "d/1");
    expect(f.mock.calls.map((c) => c[0])).toEqual([
      "/api/seo/a%2Fb/wordpress",
      "/api/seo/s%201/wordpress/terms",
      "/api/seo/s1/redaction/documents/d%2F1/publier",
    ]);
    for (const c of f.mock.calls) expect(c[1]?.method ?? "GET").toBe("GET");
  });

  it("saveConnection : PUT avec le corps JSON, mot de passe jamais dans l'URL", async () => {
    const f = stub(() => json({ configured: true }));
    await saveConnection("s1", { siteUrl: "https://x.fr", username: "u", appPassword: "secret-pw" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("/api/seo/s1/wordpress");
    expect(url).not.toContain("secret-pw");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ siteUrl: "https://x.fr", username: "u", appPassword: "secret-pw" });
  });

  it("deleteConnection : DELETE, 204 accepté", async () => {
    const f = stub(() => new Response(null, { status: 204 }));
    await expect(deleteConnection("s1")).resolves.toBeUndefined();
    expect(f.mock.calls[0][1]?.method).toBe("DELETE");
  });

  it("testConnection : corps vide sans argument, valeurs saisies sinon", async () => {
    const f = stub(() => json({ ok: true, message: "ok" }));
    await testConnection("s1");
    await testConnection("s1", { siteUrl: "https://x.fr", username: "u", appPassword: "pw" });
    expect(f.mock.calls[0][0]).toBe("/api/seo/s1/wordpress/test");
    expect(f.mock.calls[0][1]?.method).toBe("POST");
    expect(f.mock.calls[0][1]?.body).toBeUndefined();
    expect(JSON.parse(String(f.mock.calls[1][1]?.body))).toEqual({ siteUrl: "https://x.fr", username: "u", appPassword: "pw" });
    expect(f.mock.calls[1][0]).not.toContain("pw");
  });

  it("publishDocument : POST JSON et résultat", async () => {
    const f = stub(() =>
      json({ postId: 5, editUrl: "https://x.fr/wp-admin", status: "draft", sentAt: "2026-10-24T10:00:00Z", updated: false }),
    );
    const r = await publishDocument("s1", "d1", { categoryIds: [1], tagIds: [], newTags: ["a"], excerpt: "e" });
    expect(r.postId).toBe(5);
    expect(f.mock.calls[0][0]).toBe("/api/seo/s1/redaction/documents/d1/publier");
    expect(f.mock.calls[0][1]?.method).toBe("POST");
    expect(JSON.parse(String(f.mock.calls[0][1]?.body)).newTags).toEqual(["a"]);
  });

  it("publishDocument : lit {error, code} et lève WordPressApiError", async () => {
    stub(() => json({ error: "L'article n'existe plus.", code: "POST_GONE" }, 409));
    const e = await publishDocument("s1", "d1", { categoryIds: [], tagIds: [], newTags: [], excerpt: "" }).catch((x) => x);
    expect(e).toBeInstanceOf(WordPressApiError);
    expect(e.status).toBe(409);
    expect(e.code).toBe("POST_GONE");
    expect(e.message).toBe("L'article n'existe plus.");
  });

  it("publishDocument : conserve l'adresse publique d'un article déjà en ligne", async () => {
    stub(() => json({ error: "Déjà publié.", code: "ALREADY_LIVE", liveUrl: "https://x.fr/article" }, 409));
    const e = await publishDocument("s1", "d1", { categoryIds: [], tagIds: [], newTags: [], excerpt: "" }).catch((x) => x);
    expect(e.code).toBe("ALREADY_LIVE");
    expect(e.liveUrl).toBe("https://x.fr/article");
  });

  it("publishDocument : réponse d'erreur non JSON -> message générique", async () => {
    stub(() => new Response("<html>", { status: 502 }));
    const e = await publishDocument("s1", "d1", { categoryIds: [], tagIds: [], newTags: [], excerpt: "" }).catch((x) => x);
    expect(e).toBeInstanceOf(WordPressApiError);
    expect(e.message).toBe("Erreur 502");
    expect(e.code).toBeUndefined();
  });
});
