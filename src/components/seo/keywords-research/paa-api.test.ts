import { afterEach, describe, expect, it, vi } from "vitest";
import { createRemoteKeywordsApi } from "./keywords-api";

afterEach(() => vi.unstubAllGlobals());

describe("listQuestions", () => {
  it("lit la route des questions (lecture seule) et normalise la réponse", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        urls.push(`${init?.method ?? "GET"} ${url}`);
        return new Response(JSON.stringify({ questions: [{ id: 1, keyword: "a", question: "A ?" }], truncated: true }), { status: 200 });
      }),
    );
    const api = createRemoteKeywordsApi("s1");
    const res = await api.listQuestions!({ keyword: "a b", limit: 50 });
    expect(urls).toEqual(["GET /api/seo/s1/mots-cles/questions?mot=a+b&limite=50"]);
    expect(res.questions).toHaveLength(1);
    expect(res.truncated).toBe(true);
    await api.listQuestions!();
    expect(urls[1]).toBe("GET /api/seo/s1/mots-cles/questions?");
  });

  it("corps vide ou inattendu : liste vide ; erreur serveur : message conservé", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ questions: "oups" }), { status: 200 })));
    expect(await createRemoteKeywordsApi("s1").listQuestions!()).toEqual({ questions: [], truncated: false });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Site introuvable." }), { status: 404 })));
    await expect(createRemoteKeywordsApi("s1").listQuestions!()).rejects.toMatchObject({ status: 404, message: "Site introuvable." });
  });
});
