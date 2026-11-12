import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { KeywordCard, KeywordEnvelope } from "@/lib/seo/keywords-research/engine-types";
import { parseKeywordFilter, type KeywordCluster, type KeywordIdea } from "@/lib/seo/keywords-research/types";
import { CodedApiError, CostChangedError } from "./api-errors";
import {
  PAGE_SIZE,
  SEARCH_NOT_CACHED_MESSAGE,
  createRemoteKeywordsApi,
  fileNameFromDisposition,
  handoffResultFrom,
  quoteFromEnvelope,
} from "./keywords-api";

const PARAMS = { query: "audit seo", locationCode: 2250, languageCode: "fr" };
const BASE = "/api/seo/s1/mots-cles";

interface Call {
  url: string;
  method: string;
  body: unknown;
}

/** Remplace `fetch` : chaque appel est enregistré, la réponse vient du routeur de test. */
function stubFetch(route: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const mock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
    const call: Call = { url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    return route(call, calls.length - 1);
  });
  vi.stubGlobal("fetch", mock);
  return { mock, calls };
}

const jsonResponse = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });
const SPEND = { month: "2026-10", spentUsd: 3, capUsd: 50, remainingUsd: 47, paused: false, configured: true };

function envelope<T>(over: Partial<KeywordEnvelope<T>> = {}): KeywordEnvelope<T> {
  return {
    status: "needs_call",
    data: null,
    fromCache: false,
    fresh: false,
    collectedAt: null,
    dataDate: null,
    expiresAt: null,
    estimateUsd: 0.0321,
    estimateParts: [{ label: "Fiche du mot-clé", usd: 0.0321 }],
    chargedUsd: null,
    spend: SPEND,
    message: null,
    ...over,
  };
}

const CARD = { overview: { query: "audit seo", locationCode: 2250, languageCode: "fr" }, serp: { rows: [] } } as unknown as KeywordCard;

function idea(keyword: string, over: Partial<KeywordIdea> = {}): KeywordIdea {
  return { keyword, volume: 100, difficulty: 30, difficultyLevel: "easy", intent: "informational", cpc: 1.5, competition: 0.2, wordCount: 2, serpFeatures: [], ...over };
}

function view(page: number, pageCount: number, ideas: KeywordIdea[], over: Record<string, unknown> = {}) {
  return {
    mode: "broad",
    seed: "audit seo",
    locationCode: 2250,
    languageCode: "fr",
    providerTotal: 1500,
    fetchedCount: 450,
    filteredCount: 450,
    page,
    pageSize: PAGE_SIZE,
    pageCount,
    sort: "volume:desc",
    ideas,
    clusters: null,
    estimatedCostUsd: 0.06,
    actualCostUsd: 0.06,
    fromCache: false,
    collectedAt: "2026-10-22T08:00:00.000Z",
    ...over,
  };
}

const IDEAS_QUERY = { ...PARAMS, mode: "broad" as const, limit: 300 };
const FICHE = `${BASE}/recherche/fiche`;
const IDEES = `${BASE}/recherche/idees`;

afterEach(() => vi.unstubAllGlobals());

describe("outils", () => {
  it("nom de fichier de l'en-tête Content-Disposition", () => {
    expect(fileNameFromDisposition('attachment; filename="export.csv"')).toBe("export.csv");
    expect(fileNameFromDisposition("attachment; filename=export.csv")).toBe("export.csv");
    expect(fileNameFromDisposition("attachment; filename*=UTF-8''mots%20cl%C3%A9s.csv")).toBe("mots clés.csv");
    expect(fileNameFromDisposition("inline")).toBeNull();
    expect(fileNameFromDisposition(null)).toBeNull();
  });

  it("demo vaut false et les groupes de repli se calculent sans réseau", () => {
    const { mock } = stubFetch(() => jsonResponse({}));
    const api = createRemoteKeywordsApi("s1");
    expect(api.demo).toBe(false);
    expect(api.groupIdeas([])).toEqual([]);
    expect(api.groupIdeas([idea("audit seo"), idea("audit seo gratuit"), idea("audit seo prix")]).length).toBeGreaterThan(0);
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("devis d'une enveloppe", () => {
  it("des données prêtes : copie en mémoire, gratuite à afficher ; le coût est celui d'une actualisation", () => {
    const quote = quoteFromEnvelope(envelope({ status: "ready", data: CARD, fromCache: true, collectedAt: "2026-10-20T08:00:00.000Z", estimateUsd: 0.05 }));
    expect(quote).toMatchObject({ fromCache: true, cachedAt: "2026-10-20T08:00:00.000Z", exceedsCap: false, spentUsd: 3, capUsd: 50 });
    expect(quote.estimate).toEqual({ usd: 0.05, parts: [{ label: "Fiche du mot-clé", usd: 0.0321 }] });
  });

  it("appel nécessaire sans données : fromCache vrai dans l'enveloppe ne fait pas une copie en mémoire", () => {
    const quote = quoteFromEnvelope(envelope({ status: "needs_call", data: null, fromCache: true }));
    expect(quote.fromCache).toBe(false);
    expect(quote.cachedAt).toBeNull();
  });

  it("plafond atteint ou dépassé : confirmation bloquée", () => {
    expect(quoteFromEnvelope(envelope({ status: "cap_reached", message: "Plafond." })).exceedsCap).toBe(true);
    expect(quoteFromEnvelope(envelope({ spend: { ...SPEND, spentUsd: 49.99 }, estimateUsd: 0.5 })).exceedsCap).toBe(true);
  });

  it("non configuré : erreur 503 avec le message du serveur", () => {
    const run = () => quoteFromEnvelope(envelope({ status: "not_configured", message: "Identifiants absents." }));
    expect(run).toThrow(ApiError);
    expect(run).toThrow("Identifiants absents.");
    try {
      run();
    } catch (error) {
      expect(error).toMatchObject({ status: 503, code: "not_configured" });
    }
  });
});

describe("fiche", () => {
  it("devis : GET sans appel facturé, siteId encodé, paramètres q, lieu, langue", async () => {
    const { calls } = stubFetch(() => jsonResponse(envelope()));
    const quote = await createRemoteKeywordsApi("site 1/é").quoteCard(PARAMS);
    expect(calls).toEqual([{ url: "/api/seo/site%201%2F%C3%A9/mots-cles/recherche/fiche?q=audit+seo&lieu=2250&langue=fr", method: "GET", body: undefined }]);
    expect(quote.estimate.usd).toBe(0.0321);
  });

  it("exécution : POST avec maxCostUsd = le devis affiché, refresh faux par défaut", async () => {
    const { calls } = stubFetch((call) =>
      call.method === "GET" ? jsonResponse(envelope({ estimateUsd: 0.0321 })) : jsonResponse(envelope({ status: "ready", data: CARD, chargedUsd: 0.0321, fromCache: false })),
    );
    const api = createRemoteKeywordsApi("s1");
    await api.quoteCard(PARAMS);
    const card = await api.fetchCard(PARAMS);
    expect(calls[1]).toEqual({ url: FICHE, method: "POST", body: { ...PARAMS, refresh: false, maxCostUsd: 0.0321 } });
    expect(card).toEqual({ overview: CARD.overview, serp: CARD.serp, fromCache: false, actualCostUsd: 0.0321 });
  });

  it("actualisation forcée : refresh vrai ; copie servie : coût réel nul", async () => {
    const { calls } = stubFetch((call) =>
      call.method === "GET"
        ? jsonResponse(envelope({ status: "ready", data: CARD, fromCache: true, estimateUsd: 0.05 }))
        : jsonResponse(envelope({ status: "ready", data: CARD, fromCache: true, chargedUsd: null })),
    );
    const api = createRemoteKeywordsApi("s1");
    await api.quoteCard(PARAMS);
    const card = await api.fetchCard(PARAMS, { force: true });
    expect(calls[1].body).toEqual({ ...PARAMS, refresh: true, maxCostUsd: 0.05 });
    expect(card).toMatchObject({ fromCache: true, actualCostUsd: 0 });
  });

  it("sans devis affiché : le devis est relu avant le POST, jamais de POST sans maxCostUsd", async () => {
    const { calls } = stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope({ estimateUsd: 0.07 })) : jsonResponse(envelope({ status: "ready", data: CARD }))));
    await createRemoteKeywordsApi("s1").fetchCard(PARAMS);
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    expect(calls[1].body).toMatchObject({ maxCostUsd: 0.07 });
  });

  it("réponse sans données : erreur 502 lisible", async () => {
    stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope()) : jsonResponse(envelope({ status: "ready", data: null }))));
    await expect(createRemoteKeywordsApi("s1").fetchCard(PARAMS)).rejects.toMatchObject({ status: 502 });
  });

  it("402 plafond atteint et 503 non configuré : ApiError avec le message du serveur", async () => {
    const api = createRemoteKeywordsApi("s1");
    for (const [status, code, message] of [
      [402, "cap_reached", "Le plafond mensuel est atteint."],
      [503, "not_configured", "DataForSEO n'est pas configuré."],
    ] as const) {
      stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope()) : jsonResponse({ error: message, code, envelope: envelope() }, status)));
      const error = await api.fetchCard(PARAMS).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status, message, code });
    }
  });

  it("409 site archivé : le code est conservé", async () => {
    stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope()) : jsonResponse({ error: "Ce site est archivé.", code: "site_archived" }, 409)));
    const error = await createRemoteKeywordsApi("s1").fetchCard(PARAMS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CodedApiError);
    expect(error).not.toBeInstanceOf(CostChangedError);
    expect(error).toMatchObject({ status: 409, code: "site_archived" });
  });

  it("409 coût changé : message français et nouveau devis, pas une erreur muette", async () => {
    const { calls } = stubFetch((call, index) => {
      if (call.method === "POST") return jsonResponse({ error: "Le coût de cette recherche a changé (0,2000 $ au lieu de 0,0321 $ annoncés) : relancez-la.", code: "cost_changed" }, 409);
      return jsonResponse(envelope({ estimateUsd: index === 0 ? 0.0321 : 0.2 }));
    });
    const api = createRemoteKeywordsApi("s1");
    await api.quoteCard(PARAMS);
    const error = await api.fetchCard(PARAMS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CostChangedError);
    expect((error as CostChangedError).message).toContain("a changé");
    expect((error as CostChangedError).quote?.estimate.usd).toBe(0.2);
    // Le nouveau montant devient le plafond de la confirmation suivante.
    await api.fetchCard(PARAMS).catch(() => undefined);
    expect(calls.filter((c) => c.method === "POST")[1].body).toMatchObject({ maxCostUsd: 0.2 });
  });

  it("panne réseau : ApiError lisible", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    await expect(createRemoteKeywordsApi("s1").quoteCard(PARAMS)).rejects.toMatchObject({ status: 0, message: expect.stringContaining("injoignable") });
  });
});

describe("idées", () => {
  it("devis : GET avec mode, limite et une idée par page", async () => {
    const { calls } = stubFetch(() => jsonResponse(envelope({ estimateUsd: 0.06 })));
    await createRemoteKeywordsApi("s1").quoteIdeas(IDEAS_QUERY);
    expect(calls).toEqual([{ url: `${IDEES}?q=audit+seo&lieu=2250&langue=fr&mode=broad&limite=300&page=1&taille=1`, method: "GET", body: undefined }]);
  });

  it("limite par défaut : 700", async () => {
    const { calls } = stubFetch(() => jsonResponse(envelope()));
    await createRemoteKeywordsApi("s1").quoteIdeas({ ...PARAMS, mode: "related" });
    expect(calls[0].url).toContain("mode=related&limite=700");
  });

  it("exécution : POST page 1 avec groupes et maxCostUsd, puis GET des pages suivantes (copie en mémoire)", async () => {
    const clusters = [{ id: "c1", label: "audit", level: 1, keywords: [], totalVolume: 0, averageDifficulty: null, children: [] }] as unknown as KeywordCluster[];
    const { calls } = stubFetch((call) => {
      if (call.method === "GET" && call.url.includes("taille=1")) return jsonResponse(envelope({ estimateUsd: 0.06 }));
      if (call.method === "POST") return jsonResponse(envelope({ status: "ready", data: view(1, 3, [idea("a"), idea("b")], { clusters }) }));
      const page = Number(/page=(\d+)/.exec(call.url)![1]);
      return jsonResponse(envelope({ status: "ready", fromCache: true, data: view(page, 3, [idea(`p${page}`)], { fromCache: true }) }));
    });
    const api = createRemoteKeywordsApi("s1");
    await api.quoteIdeas(IDEAS_QUERY);
    const result = await api.fetchIdeas(IDEAS_QUERY);

    expect(calls[1]).toEqual({
      url: IDEES,
      method: "POST",
      body: { ...IDEAS_QUERY, mode: "broad", limit: 300, page: 1, pageSize: 200, clusters: true, refresh: false, maxCostUsd: 0.06 },
    });
    const reads = calls.slice(2);
    expect(reads.map((c) => c.method)).toEqual(["GET", "GET"]);
    expect(reads.map((c) => c.url)).toEqual([
      `${IDEES}?q=audit+seo&lieu=2250&langue=fr&mode=broad&limite=300&page=2&taille=200`,
      `${IDEES}?q=audit+seo&lieu=2250&langue=fr&mode=broad&limite=300&page=3&taille=200`,
    ]);
    expect(result.ideas.map((i) => i.keyword)).toEqual(["a", "b", "p2", "p3"]);
    expect(result).toMatchObject({ mode: "broad", seed: "audit seo", total: 1500, estimatedCostUsd: 0.06, actualCostUsd: 0.06, fromCache: false, limit: 300 });
    expect(result.clusters).toEqual(clusters);
  });

  it("groupes absents : clusters nuls (l'écran calcule le repli)", async () => {
    stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope({ estimateUsd: 0.06 })) : jsonResponse(envelope({ status: "ready", data: view(1, 1, [idea("a")]) }))));
    const result = await createRemoteKeywordsApi("s1").fetchIdeas(IDEAS_QUERY);
    expect(result.clusters).toBeNull();
  });

  it("actualisation forcée : refresh vrai", async () => {
    const { calls } = stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope({ status: "ready", data: view(1, 1, []), estimateUsd: 0.06 })) : jsonResponse(envelope({ status: "ready", data: view(1, 1, []) }))));
    const api = createRemoteKeywordsApi("s1");
    await api.quoteIdeas(IDEAS_QUERY);
    await api.fetchIdeas(IDEAS_QUERY, { force: true });
    expect(calls[1].body).toMatchObject({ refresh: true, maxCostUsd: 0.06 });
  });

  it("une page suivante absente de la mémoire : erreur search_not_cached en français", async () => {
    stubFetch((call) => {
      if (call.method === "POST") return jsonResponse(envelope({ status: "ready", data: view(1, 2, [idea("a")]) }));
      if (call.url.includes("page=2")) return jsonResponse(envelope({ status: "needs_call", data: null, fromCache: true }));
      return jsonResponse(envelope());
    });
    const error = await createRemoteKeywordsApi("s1").fetchIdeas(IDEAS_QUERY).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, code: "search_not_cached", message: SEARCH_NOT_CACHED_MESSAGE });
  });

  it("402, 503 et 409 coût changé", async () => {
    const api = createRemoteKeywordsApi("s1");
    stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope()) : jsonResponse({ error: "Plafond.", code: "cap_reached" }, 402)));
    await expect(api.fetchIdeas(IDEAS_QUERY)).rejects.toMatchObject({ status: 402, message: "Plafond." });
    stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope()) : jsonResponse({ error: "Non configuré.", code: "not_configured" }, 503)));
    await expect(api.fetchIdeas(IDEAS_QUERY)).rejects.toMatchObject({ status: 503, message: "Non configuré." });
    stubFetch((call) => (call.method === "GET" ? jsonResponse(envelope({ estimateUsd: 0.5 })) : jsonResponse({ error: "Le coût a changé.", code: "cost_changed" }, 409)));
    const error = await api.fetchIdeas(IDEAS_QUERY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CostChangedError);
    expect((error as CostChangedError).quote?.estimate.usd).toBe(0.5);
  });
});

describe("stratégie", () => {
  const request = { seeds: ["audit seo", "agence seo"], locationCode: 2250, languageCode: "fr" };
  const dto = { id: "st1", status: "RUNNING", seeds: request.seeds };
  const strategyQuote = {
    estimateUsd: 0.42,
    worstCaseUsd: 1.1,
    parts: [{ label: "Idées de mots-clés", usd: 0.42 }],
    plannedKeywords: 30,
    status: "needs_call",
    message: "ok",
    spend: SPEND,
  };

  it("devis : POST action quote ; le devis vient de la route, pas du barème local", async () => {
    const { calls } = stubFetch(() => jsonResponse(strategyQuote));
    const quote = await createRemoteKeywordsApi("s1").quoteStrategy(request);
    expect(calls).toEqual([{ url: `${BASE}/strategie`, method: "POST", body: { action: "quote", ...request } }]);
    expect(quote).toMatchObject({ estimate: { usd: 0.42, parts: [{ label: "Idées de mots-clés", usd: 0.42 }] }, fromCache: false, exceedsCap: false, worstCaseUsd: 1.1, spentUsd: 3, capUsd: 50 });
  });

  it("devis : rien à payer, plafond atteint, non configuré", async () => {
    const api = createRemoteKeywordsApi("s1");
    stubFetch(() => jsonResponse({ ...strategyQuote, status: "ready", estimateUsd: 0, worstCaseUsd: 0 }));
    expect(await api.quoteStrategy(request)).toMatchObject({ fromCache: true, worstCaseUsd: null });
    stubFetch(() => jsonResponse({ ...strategyQuote, status: "cap_reached" }));
    expect((await api.quoteStrategy(request)).exceedsCap).toBe(true);
    stubFetch(() => jsonResponse({ ...strategyQuote, status: "not_configured", message: "Identifiants absents." }));
    await expect(api.quoteStrategy(request)).rejects.toMatchObject({ status: 503, message: "Identifiants absents." });
  });

  it("lancement : POST action start avec maxCostUsd = devis affiché, réponse 202 convertie en état", async () => {
    const { calls } = stubFetch((call) => (call.body && (call.body as { action: string }).action === "quote" ? jsonResponse(strategyQuote) : jsonResponse({ strategy: dto }, 202)));
    const api = createRemoteKeywordsApi("s1");
    await api.quoteStrategy(request);
    const state = await api.startStrategy(request);
    expect(calls[1]).toEqual({ url: `${BASE}/strategie`, method: "POST", body: { action: "start", ...request, maxCostUsd: 0.42 } });
    expect(state).toEqual({ strategy: dto, progress: null, resumable: false });
  });

  it("reprise : POST action resume avec l'identifiant et maxCostUsd, sans relancer de nouvelle stratégie", async () => {
    const { calls } = stubFetch((call) => (call.body && (call.body as { action: string }).action === "quote" ? jsonResponse({ ...strategyQuote, estimateUsd: 0.1 }) : jsonResponse({ strategy: dto }, 202)));
    const api = createRemoteKeywordsApi("s1");
    await api.quoteStrategy(request);
    await api.resumeStrategy("st1", request);
    expect(calls[1]).toEqual({ url: `${BASE}/strategie`, method: "POST", body: { action: "resume", strategyId: "st1", maxCostUsd: 0.1 } });
  });

  it("lancement sans devis affiché : le devis est demandé avant, jamais de lancement sans maxCostUsd", async () => {
    const { calls } = stubFetch((call) => (call.body && (call.body as { action: string }).action === "quote" ? jsonResponse(strategyQuote) : jsonResponse({ strategy: dto }, 202)));
    await createRemoteKeywordsApi("s1").startStrategy(request);
    expect(calls.map((c) => (c.body as { action: string }).action)).toEqual(["quote", "start"]);
    expect(calls[1].body).toMatchObject({ maxCostUsd: 0.42 });
  });

  it("409 coût changé au lancement : nouveau devis proposé ; 409 déjà en cours : code conservé", async () => {
    const api = createRemoteKeywordsApi("s1");
    stubFetch((call) => {
      const action = (call.body as { action: string }).action;
      if (action === "quote") return jsonResponse({ ...strategyQuote, estimateUsd: 0.9 });
      return jsonResponse({ error: "Le coût de la stratégie a changé.", code: "cost_changed" }, 409);
    });
    const changed = await api.startStrategy(request).catch((e: unknown) => e);
    expect(changed).toBeInstanceOf(CostChangedError);
    expect((changed as CostChangedError).quote?.estimate.usd).toBe(0.9);
    stubFetch((call) => ((call.body as { action: string }).action === "quote" ? jsonResponse(strategyQuote) : jsonResponse({ error: "Une stratégie est déjà en cours.", code: "strategy_running" }, 409)));
    await expect(api.startStrategy(request)).rejects.toMatchObject({ status: 409, code: "strategy_running" });
  });

  it("lecture d'une stratégie : GET par identifiant, avancement et possibilité de reprise", async () => {
    const progress = { phase: "serp", label: "Relevé des dix premiers résultats : 8 sur 16", stepsDone: 8, stepsTotal: 16 };
    const { calls } = stubFetch(() => jsonResponse({ strategy: dto, progress, resumable: true }));
    const state = await createRemoteKeywordsApi("s1").getStrategy("a b");
    expect(calls).toEqual([{ url: `${BASE}/strategie/a%20b`, method: "GET", body: undefined }]);
    expect(state).toEqual({ strategy: dto, progress, resumable: true });
  });

  it("dernière stratégie : liste limitée à 1, puis lecture de son état ; nulle s'il n'y en a pas", async () => {
    const api = createRemoteKeywordsApi("s1");
    const { calls } = stubFetch((call) => (call.url.includes("?limite=1") ? jsonResponse({ strategies: [dto] }) : jsonResponse({ strategy: dto, progress: null, resumable: false })));
    expect(await api.latestStrategy()).toEqual({ strategy: dto, progress: null, resumable: false });
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/strategie?limite=1`, `${BASE}/strategie/st1`]);
    stubFetch(() => jsonResponse({ strategies: [] }));
    expect(await api.latestStrategy()).toBeNull();
  });
});

describe("listes", () => {
  it("liste des listes", async () => {
    const { calls } = stubFetch(() => jsonResponse({ lists: [{ id: "l1" }] }));
    expect(await createRemoteKeywordsApi("s1").listLists()).toEqual([{ id: "l1" }]);
    expect(calls).toEqual([{ url: `${BASE}/listes`, method: "GET", body: undefined }]);
    stubFetch(() => jsonResponse({}));
    expect(await createRemoteKeywordsApi("s1").listLists()).toEqual([]);
  });

  it("création, modification, suppression", async () => {
    const api = createRemoteKeywordsApi("s1");
    const { calls } = stubFetch((call) => (call.method === "DELETE" ? jsonResponse({ deleted: true }) : jsonResponse({ list: { id: "l1" } }, call.method === "POST" ? 201 : 200)));
    expect(await api.createList({ name: "A", tags: [] })).toEqual({ id: "l1" });
    expect(calls[0]).toEqual({ url: `${BASE}/listes`, method: "POST", body: { name: "A", tags: [] } });
    await api.updateList("l/1", { name: "B" });
    expect(calls[1]).toEqual({ url: `${BASE}/listes/l%2F1`, method: "PATCH", body: { name: "B" } });
    await expect(api.deleteList("l1")).resolves.toBeUndefined();
    expect(calls[2]).toEqual({ url: `${BASE}/listes/l1`, method: "DELETE", body: undefined });
  });

  it("détail : toutes les pages sont lues (200 éléments par page)", async () => {
    const list = { id: "l1", name: "Ma liste" };
    const { calls } = stubFetch((call) => {
      const page = Number(/page=(\d+)/.exec(call.url)![1]);
      return jsonResponse({ list, items: [{ id: `i${page}` }], total: 450, filtered: 450, page, pageSize: 200, pageCount: 3 });
    });
    const detail = await createRemoteKeywordsApi("s1").getList("l1");
    expect(detail).toEqual({ list, items: [{ id: "i1" }, { id: "i2" }, { id: "i3" }] });
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/listes/l1?page=1&taille=200`, `${BASE}/listes/l1?page=2&taille=200`, `${BASE}/listes/l1?page=3&taille=200`]);
  });

  it("ajout : alreadyPresent devient skipped ; retrait et modification d'un élément", async () => {
    const api = createRemoteKeywordsApi("s1");
    const first = stubFetch(() => jsonResponse({ added: 1, alreadyPresent: 3, items: [] }, 201));
    expect(await api.addItems("l1", [])).toEqual({ added: 1, skipped: 3 });
    expect(first.calls[0]).toEqual({ url: `${BASE}/listes/l1/elements`, method: "POST", body: { items: [] } });
    const second = stubFetch(() => jsonResponse({ item: { id: "i1" } }));
    expect(await api.updateItem("l1", "i1", { note: "x" })).toEqual({ id: "i1" });
    expect(second.calls[0]).toEqual({ url: `${BASE}/listes/l1/elements/i1`, method: "PATCH", body: { note: "x" } });
    const third = stubFetch(() => jsonResponse({ removed: 1 }));
    await api.removeItem("l1", "i1");
    expect(third.calls[0]).toEqual({ url: `${BASE}/listes/l1/elements/i1`, method: "DELETE", body: undefined });
  });

  it("liste pleine : 409 avec son code", async () => {
    stubFetch(() => jsonResponse({ error: "Limite atteinte.", code: "list_full" }, 409));
    await expect(createRemoteKeywordsApi("s1").addItems("l1", [])).rejects.toMatchObject({ status: 409, code: "list_full" });
  });
});

describe("envoi", () => {
  const handoff = { to: "tracking" as const, keyword: "audit seo", locationCode: 2250, languageCode: "fr" };

  it("suivi : un mot-clé ajouté, lien vers les positions", async () => {
    const { calls } = stubFetch(() => jsonResponse({ to: "tracking", message: "1 mot-clé ajouté au suivi.", report: { added: 1, reactivated: 0, alreadyTracked: 0, tooShort: 0, overLimit: [], invalid: [] } }));
    const result = await createRemoteKeywordsApi("s1").sendHandoff(handoff);
    expect(calls[0]).toEqual({
      url: `${BASE}/envoi`,
      method: "POST",
      body: { to: "tracking", items: [{ keyword: "audit seo", locationCode: 2250, languageCode: "fr" }] },
    });
    expect(result).toEqual({ message: "1 mot-clé ajouté au suivi.", href: "/seo/s1/positions", created: true, outcome: "created", documentId: null });
  });

  it("suivi : déjà suivi, ou refusé (plafond de mots-clés suivis)", () => {
    const base = { to: "tracking", message: "m", report: { added: 0, reactivated: 0, alreadyTracked: 0, tooShort: 0, overLimit: [], invalid: [] } };
    expect(handoffResultFrom({ ...base, report: { ...base.report, alreadyTracked: 1 } }, "s1")).toMatchObject({ outcome: "existing", created: false, href: "/seo/s1/positions" });
    expect(handoffResultFrom({ ...base, report: { ...base.report, overLimit: ["a"] } }, "s1")).toMatchObject({ outcome: "refused", created: false, href: null });
    expect(handoffResultFrom({ ...base, report: { ...base.report, reactivated: 1 } }, "s1")).toMatchObject({ outcome: "created", created: true });
  });

  it("rédaction : document créé avec son chemin, ou brouillon vierge déjà présent", () => {
    const created = handoffResultFrom({ to: "writing", message: "1 brouillon créé.", documents: [{ to: "writing", documentId: "d1", created: true, path: "/seo/s1/redaction/d1", message: "Brouillon créé pour « audit seo »." }] }, "s1");
    expect(created).toEqual({ message: "Brouillon créé pour « audit seo ».", href: "/seo/s1/redaction/d1", created: true, outcome: "created", documentId: "d1" });
    const existing = handoffResultFrom({ to: "writing", message: "m", documents: [{ documentId: "d1", created: false, path: "/seo/s1/redaction/d1", message: "Un brouillon vide existe déjà." }] }, "s1");
    expect(existing).toMatchObject({ created: false, outcome: "existing", href: "/seo/s1/redaction/d1" });
  });

  it("superviseur blog : recommandation créée avec lien vers le superviseur", () => {
    const created = handoffResultFrom(
      {
        to: "supervisor_blog",
        message: "1 tâche de blog créée.",
        recommendations: [
          {
            to: "supervisor_blog",
            recommendationId: "rec-1",
            created: true,
            path: "/seo/superviseur?site=s1&etape=tout",
            message: "Tâche de blog créée dans le superviseur pour « audit seo ».",
          },
        ],
      },
      "s1"
    );
    expect(created).toEqual({
      message: "Tâche de blog créée dans le superviseur pour « audit seo ».",
      href: "/seo/superviseur?site=s1&etape=tout",
      created: true,
      outcome: "created",
      documentId: "rec-1",
    });
  });

  it("réponse vide : message de repli", () => {
    expect(handoffResultFrom({}, "s1")).toMatchObject({ message: "Envoi effectué.", outcome: "refused" });
  });

  it("site archivé (409) et limite de 20 envois (400) : le message du serveur est conservé", async () => {
    const api = createRemoteKeywordsApi("s1");
    stubFetch(() => jsonResponse({ error: "Ce site est archivé : désarchivez-le pour rédiger un contenu.", code: "site_archived" }, 409));
    await expect(api.sendHandoff({ ...handoff, to: "writing" })).rejects.toMatchObject({ status: 409, code: "site_archived", message: expect.stringContaining("archivé") });
    stubFetch(() => jsonResponse({ error: "Vous pouvez envoyer au plus 20 mots-clés à la fois vers la rédaction." }, 400));
    await expect(api.sendHandoff({ ...handoff, to: "writing" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("export", () => {
  const search = { type: "ideas" as const, mode: "broad" as const, seed: "audit seo", locationCode: 2250, languageCode: "fr", limit: 300, filter: { volumeMin: 100 } };
  const ideasRequest = { format: "csv" as const, columns: ["keyword" as const, "volume" as const], source: search };

  it("idées : mêmes q, lieu, langue, mode et limite que la recherche, filtre lisible par la route", async () => {
    const { calls } = stubFetch(
      () => new Response("a;b", { status: 200, headers: { "Content-Disposition": 'attachment; filename="mots-cles-idees-audit-seo.csv"', "X-Export-Truncated": "1" } }),
    );
    const file = await createRemoteKeywordsApi("s1").exportKeywords(ideasRequest);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `${BASE}/export`,
      method: "POST",
      body: { source: "idees", q: "audit seo", lieu: 2250, langue: "fr", mode: "broad", limite: 300, format: "csv", colonnes: ["keyword", "volume"], filtre: { volumeMin: 100 } },
    });
    const parsed = parseKeywordFilter((calls[0].body as { filtre: unknown }).filtre);
    expect(parsed.ok).toBe(true);
    expect(file.fileName).toBe("mots-cles-idees-audit-seo.csv");
    expect(await file.blob.text()).toBe("a;b");
    expect(file.truncated).toBe(true);
  });

  it("limite absente : 700, comme la recherche", async () => {
    const { calls } = stubFetch(() => new Response("x", { status: 200 }));
    await createRemoteKeywordsApi("s1").exportKeywords({ ...ideasRequest, source: { ...search, limit: undefined } });
    expect(calls[0].body).toMatchObject({ limite: 700 });
  });

  it("liste : source liste et identifiant", async () => {
    const { calls } = stubFetch(() => new Response("x", { status: 200 }));
    const file = await createRemoteKeywordsApi("s1").exportKeywords({ format: "xlsx", columns: ["keyword"], source: { type: "list", listId: "l1" } });
    expect(calls[0].body).toEqual({ source: "liste", liste: "l1", format: "xlsx", colonnes: ["keyword"] });
    expect(file.fileName).toBe("mots-cles.xlsx");
    expect(file.truncated).toBe(false);
  });

  it("409 search_not_cached : « Relancez d'abord la recherche… »", async () => {
    stubFetch(() => jsonResponse({ error: "Cette recherche n'a pas encore été faite.", code: "search_not_cached" }, 409));
    const error = await createRemoteKeywordsApi("s1").exportKeywords(ideasRequest).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, code: "search_not_cached" });
    expect((error as Error).message.startsWith("Relancez d’abord la recherche")).toBe(true);
  });

  it("autre erreur : le message du serveur est propagé", async () => {
    stubFetch(() => jsonResponse({ error: "Aucun mot-clé à exporter." }, 404));
    await expect(createRemoteKeywordsApi("s1").exportKeywords(ideasRequest)).rejects.toMatchObject({ status: 404, message: "Aucun mot-clé à exporter." });
  });

  it("sélection : envoyée à la route d'export (POST keywords) avec la recherche, sans filtre, en CSV comme en Excel", async () => {
    const { calls } = stubFetch(
      () => new Response("a;b", { status: 200, headers: { "Content-Disposition": 'attachment; filename="mots-cles-idees-audit-seo-2026-10-22.csv"' } }),
    );
    const api = createRemoteKeywordsApi("s1");
    const selection = ["audit seo", "audit prix"];
    const csv = await api.exportKeywords({ format: "csv", columns: ["keyword", "volume"], source: { ...search, keywords: selection } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${BASE}/export`, method: "POST" });
    expect(calls[0].body).toEqual({
      source: "idees",
      q: "audit seo",
      lieu: 2250,
      langue: "fr",
      mode: "broad",
      limite: 300,
      format: "csv",
      colonnes: ["keyword", "volume"],
      keywords: selection,
    });
    expect(csv.fileName).toBe("mots-cles-idees-audit-seo-2026-10-22.csv");
    expect(await csv.blob.text()).toBe("a;b");

    await api.exportKeywords({ format: "xlsx", columns: ["keyword"], source: { ...search, keywords: selection } });
    expect(calls).toHaveLength(2);
    expect(calls[1].body).toMatchObject({ format: "xlsx", keywords: selection });
    expect(calls[1].body).not.toHaveProperty("filtre");
  });

  it("sélection vide : traitée comme un export de tous les résultats filtrés", async () => {
    const { calls } = stubFetch(() => new Response("x", { status: 200 }));
    await createRemoteKeywordsApi("s1").exportKeywords({ ...ideasRequest, source: { ...search, keywords: [] } });
    expect(calls[0].body).toMatchObject({ filtre: { volumeMin: 100 } });
    expect(calls[0].body).not.toHaveProperty("keywords");
  });

  it("sélection : 409 search_not_cached traduit en consigne de relancer la recherche", async () => {
    stubFetch(() => jsonResponse({ error: "Cette recherche n'a pas encore été faite.", code: "search_not_cached" }, 409));
    await expect(
      createRemoteKeywordsApi("s1").exportKeywords({ format: "xlsx", columns: ["keyword"], source: { ...search, keywords: ["a"] } }),
    ).rejects.toMatchObject({ status: 409, code: "search_not_cached" });
  });
});

describe("erreurs du serveur", () => {
  it("réponse non JSON : message générique avec le code", async () => {
    stubFetch(() => new Response("boom", { status: 500 }));
    await expect(createRemoteKeywordsApi("s1").listLists()).rejects.toMatchObject({ status: 500, message: "Erreur 500" });
  });
});
