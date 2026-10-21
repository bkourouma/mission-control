import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { addKeyword, adoptOrphans, GENERIC_ERROR_MESSAGE, importFromSearchConsole, importKeywordsFile, keywordsErrorMessage, UNAVAILABLE_MESSAGE } from "./keywords-api";

describe("keywordsErrorMessage", () => {
  it("relaie le message français du serveur (400, 404, 409)", () => {
    expect(keywordsErrorMessage(new ApiError(404, "Site introuvable."))).toBe("Site introuvable.");
    expect(keywordsErrorMessage(new ApiError(404, "Mot-clé introuvable."))).toBe("Mot-clé introuvable.");
    expect(keywordsErrorMessage(new ApiError(409, "Limite de 500 mots-clés suivis atteinte : écartez-en avant d'en suivre un autre."))).toContain("Limite de 500");
    expect(keywordsErrorMessage(new ApiError(400, "Ce site est archivé : réactivez-le pour modifier ses mots-clés."))).toContain("archivé");
  });
  it("le repli « indisponible » est réservé au 405", () => {
    expect(keywordsErrorMessage(new ApiError(405, "Erreur 405"))).toBe(UNAVAILABLE_MESSAGE);
    expect(keywordsErrorMessage(new ApiError(404, "Erreur 404"))).toBe("Erreur 404");
  });
  it("erreur inconnue : message générique", () => {
    expect(keywordsErrorMessage("boom")).toBe(GENERIC_ERROR_MESSAGE);
    expect(keywordsErrorMessage(new Error(""))).toBe(GENERIC_ERROR_MESSAGE);
  });
});

describe("appels", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(json: unknown) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(json), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const lastCall = (m: ReturnType<typeof stubFetch>) => {
    const [url, init] = m.mock.calls[0] as unknown as [string, RequestInit];
    return { url, method: init.method, body: init.body ? JSON.parse(init.body as string) : undefined };
  };

  it("ajout unitaire : POST sur la collection", async () => {
    const m = stubFetch({ added: 1 });
    await addKeyword("s 1", { query: "seo" });
    expect(lastCall(m)).toEqual({ url: "/api/seo/s%201/mots-cles", method: "POST", body: { query: "seo" } });
  });
  it("import de fichier : contenu brut, sans analyse côté client", async () => {
    const m = stubFetch({});
    await importKeywordsFile("s1", "a;b\nc", "liste.csv", "Blog");
    expect(lastCall(m)).toEqual({ url: "/api/seo/s1/mots-cles/import", method: "POST", body: { content: "a;b\nc", filename: "liste.csv", tags: ["blog"] } });
  });
  it("Search Console : seules les valeurs saisies partent", async () => {
    const m = stubFetch({});
    await importFromSearchConsole("s1", { days: 30 });
    expect(lastCall(m)).toEqual({ url: "/api/seo/s1/mots-cles/import-search-console", method: "POST", body: { days: 30 } });
  });
  it("rattachement : POST sans corps", async () => {
    const m = stubFetch({ adopted: 0, skipped: 0, overLimit: 0 });
    await adoptOrphans("s1");
    expect(lastCall(m)).toEqual({ url: "/api/seo/s1/mots-cles/rattacher", method: "POST", body: undefined });
  });
});
