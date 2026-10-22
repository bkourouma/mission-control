import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { createRemoteKeywordsApi, fileNameFromDisposition, unwrap, unwrapArray, unwrapListDetail } from "./keywords-api";

const PARAMS = { query: "audit seo", locationCode: 2250, languageCode: "fr" };

interface Call {
  url: string;
  method: string | undefined;
  body: unknown;
}

function stubFetch(respond: () => Response | Promise<Response>) {
  const mock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => respond());
  vi.stubGlobal("fetch", mock);
  const call = (index = 0): Call => {
    const [url, init] = mock.mock.calls[index] as unknown as [string, RequestInit | undefined];
    return { url, method: init?.method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
  };
  return { mock, call };
}

const jsonResponse = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });

afterEach(() => vi.unstubAllGlobals());

describe("déballage", () => {
  it("accepte une réponse nue ou enveloppée", () => {
    expect(unwrap({ list: { id: "a" } }, ["list"])).toEqual({ id: "a" });
    expect(unwrap({ id: "a" }, ["list"])).toEqual({ id: "a" });
    expect(unwrap(null, ["list"])).toBeNull();
  });
  it("tableaux : nus, enveloppés ou invalides", () => {
    expect(unwrapArray([1, 2], ["lists"])).toEqual([1, 2]);
    expect(unwrapArray({ lists: [1] }, ["lists", "items"])).toEqual([1]);
    expect(unwrapArray({ items: [3] }, ["lists", "items"])).toEqual([3]);
    expect(unwrapArray({ lists: "x" }, ["lists"])).toEqual([]);
    expect(unwrapArray(undefined, ["lists"])).toEqual([]);
  });
  it("détail d'une liste sous trois formes", () => {
    const list = { id: "l1", name: "Ma liste" };
    const items = [{ id: "i1" }];
    expect(unwrapListDetail({ list, items })).toEqual({ list, items });
    expect(unwrapListDetail({ list: { ...list, items } })).toEqual({ list, items });
    expect(unwrapListDetail({ ...list, items })).toEqual({ list, items });
    expect(() => unwrapListDetail({ nope: true })).toThrow(ApiError);
  });
  it("nom de fichier de l'en-tête Content-Disposition", () => {
    expect(fileNameFromDisposition('attachment; filename="export.csv"')).toBe("export.csv");
    expect(fileNameFromDisposition("attachment; filename=export.csv")).toBe("export.csv");
    expect(fileNameFromDisposition("attachment; filename*=UTF-8''mots%20cl%C3%A9s.csv")).toBe("mots clés.csv");
    expect(fileNameFromDisposition("inline")).toBeNull();
    expect(fileNameFromDisposition(null)).toBeNull();
  });
});

describe("fiche et idées", () => {
  it("devis de la fiche : POST avec devis: true, siteId encodé", async () => {
    const quote = { estimate: { usd: 0.03, calls: [] }, fromCache: false, cachedAt: null, spentUsd: 1, capUsd: 50, exceedsCap: false };
    const { call } = stubFetch(() => jsonResponse(quote));
    const result = await createRemoteKeywordsApi("site 1/é").quoteCard(PARAMS);
    expect(result).toEqual(quote);
    expect(call()).toEqual({
      url: "/api/seo/site%201%2F%C3%A9/mots-cles/recherche/fiche",
      method: "POST",
      body: { ...PARAMS, devis: true },
    });
  });

  it("fiche : force n'est envoyé que s'il est demandé, réponse enveloppée acceptée", async () => {
    const card = { overview: { query: "audit seo" }, serp: { rows: [] }, fromCache: false, actualCostUsd: 0.03 };
    const { call } = stubFetch(() => jsonResponse({ card }));
    const api = createRemoteKeywordsApi("s1");
    expect(await api.fetchCard(PARAMS)).toEqual(card);
    expect(call(0).body).toEqual(PARAMS);
    await api.fetchCard(PARAMS, { force: true });
    expect(call(1).body).toEqual({ ...PARAMS, force: true });
  });

  it("idées : devis et recherche sur la route des idées", async () => {
    const result = { mode: "broad", seed: "audit seo", ideas: [], total: 0 };
    const { call } = stubFetch(() => jsonResponse(result));
    const api = createRemoteKeywordsApi("s1");
    const query = { ...PARAMS, mode: "broad" as const, limit: 300 };
    await api.quoteIdeas(query);
    expect(call(0)).toEqual({ url: "/api/seo/s1/mots-cles/recherche/idees", method: "POST", body: { ...query, devis: true } });
    expect(await api.fetchIdeas(query, { force: true })).toEqual(result);
    expect(call(1).body).toEqual({ ...query, force: true });
  });

  it("groupIdeas ne fait aucun appel réseau", () => {
    const { mock } = stubFetch(() => jsonResponse({}));
    expect(createRemoteKeywordsApi("s1").groupIdeas([])).toEqual([]);
    expect(mock).not.toHaveBeenCalled();
  });

  it("demo vaut false", () => {
    expect(createRemoteKeywordsApi("s1").demo).toBe(false);
  });
});

describe("stratégie", () => {
  const dto = { id: "st1", status: "RUNNING" };

  it("devis, lancement et lecture par identifiant", async () => {
    const { call } = stubFetch(() => jsonResponse(dto, 201));
    const api = createRemoteKeywordsApi("s1");
    const request = { seeds: ["audit seo"], locationCode: 2250, languageCode: "fr" };
    await api.quoteStrategy(request);
    expect(call(0)).toEqual({ url: "/api/seo/s1/mots-cles/strategie", method: "POST", body: { ...request, devis: true } });
    expect(await api.startStrategy(request)).toEqual(dto);
    expect(call(1).body).toEqual(request);
    await api.getStrategy("a b");
    expect(call(2)).toEqual({ url: "/api/seo/s1/mots-cles/strategie?id=a%20b", method: undefined, body: undefined });
  });

  it("dernière stratégie : 204, corps nul ou enveloppe vide donnent null", async () => {
    const api = createRemoteKeywordsApi("s1");
    stubFetch(() => new Response(null, { status: 204 }));
    expect(await api.latestStrategy()).toBeNull();
    stubFetch(() => jsonResponse(null));
    expect(await api.latestStrategy()).toBeNull();
    stubFetch(() => jsonResponse({ strategy: null }));
    expect(await api.latestStrategy()).toBeNull();
    stubFetch(() => jsonResponse({ strategy: dto }));
    expect(await api.latestStrategy()).toEqual(dto);
    stubFetch(() => jsonResponse(dto));
    expect(await api.latestStrategy()).toEqual(dto);
  });
});

describe("listes", () => {
  it("liste des listes : tableau nu ou enveloppé", async () => {
    const api = createRemoteKeywordsApi("s1");
    const { call } = stubFetch(() => jsonResponse({ lists: [{ id: "l1" }] }));
    expect(await api.listLists()).toEqual([{ id: "l1" }]);
    expect(call()).toEqual({ url: "/api/seo/s1/mots-cles/listes", method: undefined, body: undefined });
    stubFetch(() => jsonResponse([{ id: "l2" }]));
    expect(await api.listLists()).toEqual([{ id: "l2" }]);
  });

  it("création, modification, suppression", async () => {
    const api = createRemoteKeywordsApi("s1");
    const { call } = stubFetch(() => jsonResponse({ list: { id: "l1" } }));
    expect(await api.createList({ name: "A", tags: [] })).toEqual({ id: "l1" });
    expect(call(0)).toEqual({ url: "/api/seo/s1/mots-cles/listes", method: "POST", body: { name: "A", tags: [] } });
    await api.updateList("l/1", { name: "B" });
    expect(call(1)).toEqual({ url: "/api/seo/s1/mots-cles/listes/l%2F1", method: "PATCH", body: { name: "B" } });
    stubFetch(() => new Response(null, { status: 204 }));
    await expect(api.deleteList("l1")).resolves.toBeUndefined();
  });

  it("détail, ajout, retrait et modification d'un élément", async () => {
    const api = createRemoteKeywordsApi("s1");
    const { call } = stubFetch(() => jsonResponse({ list: { id: "l1" }, items: [] }));
    expect(await api.getList("l1")).toEqual({ list: { id: "l1" }, items: [] });
    expect(call(0).url).toBe("/api/seo/s1/mots-cles/listes/l1");
    stubFetch(() => jsonResponse({ added: 2 }));
    expect(await api.addItems("l1", [])).toEqual({ added: 2, skipped: 0 });
    const second = stubFetch(() => jsonResponse({ added: 1, skipped: 3 }));
    expect(await api.addItems("l1", [])).toEqual({ added: 1, skipped: 3 });
    expect(second.call()).toEqual({ url: "/api/seo/s1/mots-cles/listes/l1/elements", method: "POST", body: { items: [] } });
    const third = stubFetch(() => jsonResponse({ item: { id: "i1" } }));
    expect(await api.updateItem("l1", "i1", { note: "x" })).toEqual({ id: "i1" });
    expect(third.call()).toEqual({ url: "/api/seo/s1/mots-cles/listes/l1/elements/i1", method: "PATCH", body: { note: "x" } });
    const fourth = stubFetch(() => new Response(null, { status: 204 }));
    await api.removeItem("l1", "i1");
    expect(fourth.call()).toEqual({ url: "/api/seo/s1/mots-cles/listes/l1/elements/i1", method: "DELETE", body: undefined });
  });
});

describe("envoi", () => {
  it("renvoie un résultat complété si le serveur omet des champs", async () => {
    const handoff = { to: "tracking" as const, keyword: "audit seo", locationCode: 2250, languageCode: "fr" };
    const { call } = stubFetch(() => jsonResponse({ message: "Ajouté.", href: "/seo/s1/positions", created: false }));
    expect(await createRemoteKeywordsApi("s1").sendHandoff(handoff)).toEqual({ message: "Ajouté.", href: "/seo/s1/positions", created: false });
    expect(call()).toEqual({ url: "/api/seo/s1/mots-cles/envoi", method: "POST", body: handoff });
    stubFetch(() => jsonResponse({}));
    expect(await createRemoteKeywordsApi("s1").sendHandoff(handoff)).toEqual({ message: "Envoi effectué.", href: null, created: true });
  });
});

describe("export", () => {
  const request = { format: "csv" as const, columns: ["keyword" as const], source: { type: "list" as const, listId: "l1" } };

  it("lit le nom du fichier dans Content-Disposition", async () => {
    const { call } = stubFetch(
      () => new Response("a;b", { status: 200, headers: { "Content-Disposition": 'attachment; filename="audit-seo.csv"', "Content-Type": "text/csv" } }),
    );
    const file = await createRemoteKeywordsApi("s1").exportKeywords(request);
    expect(file.fileName).toBe("audit-seo.csv");
    expect(await file.blob.text()).toBe("a;b");
    expect(call()).toEqual({ url: "/api/seo/s1/mots-cles/export", method: "POST", body: request });
  });

  it("repli sur mots-cles.csv ou mots-cles.xlsx", async () => {
    stubFetch(() => new Response("x", { status: 200 }));
    const api = createRemoteKeywordsApi("s1");
    expect((await api.exportKeywords(request)).fileName).toBe("mots-cles.csv");
    expect((await api.exportKeywords({ ...request, format: "xlsx" })).fileName).toBe("mots-cles.xlsx");
  });

  it("propage le message d'erreur JSON", async () => {
    stubFetch(() => jsonResponse({ error: "Aucun mot-clé à exporter." }, 404));
    const error = await createRemoteKeywordsApi("s1").exportKeywords(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, message: "Aucun mot-clé à exporter." });
  });
});

describe("erreurs du serveur", () => {
  it.each([
    [402, "Le plafond mensuel est atteint."],
    [503, "DataForSEO n'est pas configuré."],
    [404, "Liste introuvable."],
  ])("%i : le message du serveur est conservé", async (status, message) => {
    stubFetch(() => jsonResponse({ error: message }, status));
    const api = createRemoteKeywordsApi("s1");
    for (const run of [() => api.fetchCard(PARAMS), () => api.getList("l1"), () => api.sendHandoff({ to: "writing", keyword: "a", locationCode: 1, languageCode: "fr" })]) {
      const error = await run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status, message });
    }
  });

  it("réponse non JSON : message générique avec le code", async () => {
    stubFetch(() => new Response("boom", { status: 500 }));
    await expect(createRemoteKeywordsApi("s1").listLists()).rejects.toMatchObject({ status: 500, message: "Erreur 500" });
  });
});
