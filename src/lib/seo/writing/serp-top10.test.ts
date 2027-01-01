import { describe, expect, it } from "vitest";
import { DataForSeoApiError, DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { NOW, envelope, mockTransport } from "@/lib/dataforseo/test-helpers";
import { LABS_CACHE_KINDS, keywordCacheTarget } from "@/lib/seo/keywords-research/cost";
import fixtureQuestions from "./fixtures/serp-questions-result.json";
import { createMemorySerpTopCache, createPrismaSerpTopCache, getSerpTop10, parseSerpQuestions, parseSerpTop10, peekSerpTop10, type SerpCachePrismaLike } from "./serp-top10";

/** Forme supposée d'après la documentation DataForSEO (à confirmer au premier appel réel). */
const organic = (rank: number, extra: Record<string, unknown> = {}) => ({
  type: "organic",
  rank_group: rank,
  rank_absolute: rank + 1,
  url: `https://www.site${rank}.fr/page`,
  domain: `www.site${rank}.fr`,
  title: `Titre ${rank}`,
  description: `Description ${rank}`,
  ...extra,
});

const FIXTURE_RESULT = {
  keyword: "logiciel immo",
  items: [
    { type: "featured_snippet", rank_group: 1, url: "https://snippet.fr/", title: "Extrait" },
    { type: "people_also_ask", rank_group: 1, items: [] },
    organic(3),
    organic(1),
    organic(2, { url: "ftp://x.fr/fichier" }),
    organic(4, { url: undefined }),
    organic(5, { description: null }),
  ],
};

const okTask = (result: unknown, extra: Record<string, unknown> = {}) => ({ id: "t-serp-1", status_code: 20000, cost: 0.0021, result: [result], ...extra });
const EXTRA = { env: { DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" } };
const P = { keyword: "  Logiciel   Immo ", locationCode: 2250, languageCode: "fr" };

describe("parseSerpTop10", () => {
  it("garde les résultats organiques valides, par rang croissant, domaine sans www", () => {
    const rows = parseSerpTop10(FIXTURE_RESULT);
    expect(rows.map((r) => r.url)).toEqual(["https://www.site1.fr/page", "https://www.site3.fr/page", "https://www.site5.fr/page"]);
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3]);
    expect(rows[0]).toEqual({ position: 1, url: "https://www.site1.fr/page", domain: "site1.fr", title: "Titre 1", description: "Description 1" });
    expect(rows[2]!.description).toBeNull();
  });
  it("10 au plus", () => {
    const items = Array.from({ length: 15 }, (_, i) => organic(i + 1));
    expect(parseSerpTop10({ items })).toHaveLength(10);
  });
  it("domaine déduit de l'adresse si absent", () => {
    const rows = parseSerpTop10({ items: [organic(1, { domain: undefined, url: "https://www.exemple.org/a" })] });
    expect(rows[0]!.domain).toBe("exemple.org");
  });
  it("forme inattendue : liste vide", () => {
    expect(parseSerpTop10(null)).toEqual([]);
    expect(parseSerpTop10({ items: "x" })).toEqual([]);
  });
  it("extrait le vrai domaine quand Google encapsule l'URL dans google.com/goto ou /url", () => {
    const rows = parseSerpTop10({
      items: [
        organic(1, {
          domain: "google.com",
          url: "https://www.google.com/goto?url=CAES123",
          breadcrumb: "https://immotopia.cloud › logiciel-syndic",
        }),
        organic(2, {
          domain: "www.google.com",
          url: "https://www.google.com/url?q=https://unitify.com/cote-divoire&sa=U",
        }),
      ],
    });
    expect(rows[0]!.domain).toBe("immotopia.cloud");
    expect(rows[1]).toMatchObject({ domain: "unitify.com", url: "https://unitify.com/cote-divoire" });
  });
});

describe("parseSerpQuestions", () => {
  it("fixture réaliste : questions nettoyées sans doublon, recherches associées (chaînes ou objets)", () => {
    const q = parseSerpQuestions(fixtureQuestions);
    expect(q.peopleAlsoAsk).toEqual(["Quel est le meilleur logiciel de syndic ?", "Combien coûte un logiciel de syndic ?"]);
    expect(q.relatedSearches).toEqual(["logiciel syndic gratuit", "logiciel syndic bénévole", "syndic en ligne"]);
  });
  it("formes absentes ou inattendues : listes vides", () => {
    const empty = { peopleAlsoAsk: [], relatedSearches: [] };
    expect(parseSerpQuestions(null)).toEqual(empty);
    expect(parseSerpQuestions({})).toEqual(empty);
    expect(parseSerpQuestions({ items: "x" })).toEqual(empty);
    expect(parseSerpQuestions({ items: [organic(1)] })).toEqual(empty);
    expect(parseSerpQuestions({ items: [{ type: "people_also_ask", items: "x" }, { type: "related_searches" }, 3, null] })).toEqual(empty);
  });
  it("10 au plus par liste, 300 caractères au plus", () => {
    const items = [
      { type: "people_also_ask", items: Array.from({ length: 15 }, (_, i) => ({ type: "people_also_ask_element", title: `Question ${i} ?` })) },
      { type: "related_searches", items: ["a".repeat(500), ...Array.from({ length: 14 }, (_, i) => `recherche ${i}`)] },
    ];
    const q = parseSerpQuestions({ items });
    expect(q.peopleAlsoAsk).toHaveLength(10);
    expect(q.relatedSearches).toHaveLength(10);
    expect(q.relatedSearches[0]).toHaveLength(300);
  });
});

function setup(handler?: () => ReturnType<typeof envelope>) {
  const transport = mockTransport(handler ?? (() => envelope([okTask(FIXTURE_RESULT)])));
  const ledger = createMemorySpendLedger();
  const cache = createMemorySerpTopCache();
  return { transport, ledger, cache, deps: { transport, ledger, cache, now: () => NOW } };
}

describe("getSerpTop10", () => {
  it("appel, coût réel enregistré, écriture dans le cache, corps conforme", async () => {
    const { transport, ledger, cache, deps } = setup();
    const res = await getSerpTop10(P, deps);
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]).toMatchObject({
      method: "POST",
      path: "/serp/google/organic/live/advanced",
      body: [{ keyword: "logiciel immo", location_code: 2250, language_code: "fr", se_domain: "google.fr", device: "desktop", os: "windows", depth: 10, resolve_poisoned_results: true, resolve_goto_urls: true }],
    });
    expect(res).toMatchObject({ keyword: "logiciel immo", fromCache: false, costUsd: 0.0021, collectedAt: NOW.toISOString() });
    expect(res.rows).toHaveLength(3);
    expect(ledger.entries).toEqual([expect.objectContaining({ service: "serp_live_top10", costUsd: 0.0021, taskId: "t-serp-1" })]);
    expect([...cache.rows.keys()]).toEqual([`${keywordCacheTarget("logiciel immo", { format: "brief-top10" })}|2250|fr`]);
  });

  it("questions Google lues dans la même réponse, mises en cache, relues sans nouvel appel", async () => {
    const { transport, cache, deps } = setup(() => envelope([okTask(fixtureQuestions)]));
    const first = await getSerpTop10(P, deps);
    expect(first.peopleAlsoAsk).toEqual(["Quel est le meilleur logiciel de syndic ?", "Combien coûte un logiciel de syndic ?"]);
    expect(first.relatedSearches).toHaveLength(3);
    const stored = [...cache.rows.values()][0]!.payload as { v: number; peopleAlsoAsk: string[]; relatedSearches: string[] };
    expect(stored).toMatchObject({ v: 1, peopleAlsoAsk: first.peopleAlsoAsk, relatedSearches: first.relatedSearches });
    const again = await getSerpTop10(P, deps);
    expect(transport.calls).toHaveLength(1);
    expect(again).toMatchObject({ fromCache: true, peopleAlsoAsk: first.peopleAlsoAsk, relatedSearches: first.relatedSearches });
  });

  it("entrée de cache antérieure sans questions : listes vides, aucun nouvel appel", async () => {
    const { transport, cache, deps } = setup();
    const rows = [{ position: 1, url: "https://a.fr/", domain: "a.fr", title: "A", description: null }];
    await cache.put(keywordCacheTarget("logiciel immo", { format: "brief-top10" }), 2250, "fr", { payload: { v: 1, rows }, itemCount: 1, collectedAt: NOW });
    const res = await getSerpTop10(P, deps);
    expect(transport.calls).toHaveLength(0);
    expect(res).toMatchObject({ fromCache: true, peopleAlsoAsk: [], relatedSearches: [] });
  });

  it("estimation enregistrée si la réponse n'indique aucun coût", async () => {
    const { ledger, deps } = setup(() => envelope([okTask(FIXTURE_RESULT, { cost: undefined })]));
    const res = await getSerpTop10(P, deps);
    expect(res.costUsd).toBe(0.004);
    expect(ledger.entries[0]!.costUsd).toBe(0.004);
  });

  it("cache valide : aucun appel, coût nul", async () => {
    const { transport, ledger, deps } = setup();
    await getSerpTop10(P, deps);
    const again = await getSerpTop10(P, deps);
    expect(transport.calls).toHaveLength(1);
    expect(ledger.entries).toHaveLength(1);
    expect(again).toMatchObject({ fromCache: true, costUsd: 0 });
    expect(again.rows).toHaveLength(3);
  });

  it("cache périmé (31 jours) : nouvel appel ; 29 jours : cache", async () => {
    const { transport, deps } = setup();
    await getSerpTop10(P, deps);
    const day = 86_400_000;
    await getSerpTop10(P, { ...deps, now: () => new Date(NOW.getTime() + 29 * day) });
    expect(transport.calls).toHaveLength(1);
    await getSerpTop10(P, { ...deps, now: () => new Date(NOW.getTime() + 31 * day) });
    expect(transport.calls).toHaveLength(2);
  });

  it("refresh ignore le cache", async () => {
    const { transport, deps } = setup();
    await getSerpTop10(P, deps);
    const res = await getSerpTop10({ ...P, refresh: true }, deps);
    expect(transport.calls).toHaveLength(2);
    expect(res.fromCache).toBe(false);
  });

  it("charge utile de cache illisible : nouvel appel", async () => {
    const { transport, cache, deps } = setup();
    await cache.put(keywordCacheTarget("logiciel immo", { format: "brief-top10" }), 2250, "fr", { payload: { v: 2, rows: "?" }, itemCount: 0, collectedAt: NOW });
    const res = await getSerpTop10(P, deps);
    expect(transport.calls).toHaveLength(1);
    expect(res.fromCache).toBe(false);
  });

  it("plafond atteint : erreur et aucun appel", async () => {
    const { transport, cache } = setup();
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 29.999, at: NOW }]);
    await expect(getSerpTop10(P, { transport, ledger, cache, now: () => NOW, monthlyCapUsd: 30 })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    expect(transport.calls).toHaveLength(0);
    expect(cache.rows.size).toBe(0);
  });

  it("identifiants absents : DataForSeoNotConfiguredError sans toucher au cache ni au compteur", async () => {
    const cache = createMemorySerpTopCache();
    const boom = () => {
      throw new Error("accès base interdit");
    };
    const ledger = { monthSpentUsd: boom, record: boom } as never;
    await expect(getSerpTop10(P, { env: {}, cache: { get: boom, put: boom } as never, ledger })).rejects.toBeInstanceOf(DataForSeoNotConfiguredError);
    expect(cache.rows.size).toBe(0);
  });

  it("mot-clé vide : 400", async () => {
    const { deps } = setup();
    await expect(getSerpTop10({ ...P, keyword: "   " }, deps)).rejects.toMatchObject({ status: 400 });
  });

  it("erreur 40100 traduite, sans identifiant dans le message", async () => {
    const { deps } = setup(() => envelope([], 40100, 401));
    const err = await getSerpTop10(P, { ...deps, ...EXTRA }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataForSeoApiError);
    expect((err as DataForSeoApiError).code).toBe("auth");
  });

  it("tâche en erreur : coût éventuel enregistré, rien dans le cache", async () => {
    const { ledger, cache, deps } = setup(() => envelope([{ id: "t", status_code: 40501, cost: 0.002, result: null }]));
    await expect(getSerpTop10(P, deps)).rejects.toMatchObject({ code: "invalid_param" });
    expect(ledger.entries).toHaveLength(1);
    expect(cache.rows.size).toBe(0);
  });

  it("réponse sans résultat exploitable : erreur inattendue", async () => {
    const { deps } = setup(() => envelope([{ id: "t", status_code: 20000, cost: 0.002, result: null }]));
    await expect(getSerpTop10(P, deps)).rejects.toMatchObject({ code: "unexpected" });
  });

  it("panne réseau : message français sans détail", async () => {
    const { ledger, cache } = setup();
    const transport = mockTransport(() => {
      throw new Error("ECONNRESET secret");
    });
    const err = await getSerpTop10(P, { transport, ledger, cache, now: () => NOW }).catch((e: unknown) => e);
    expect((err as DataForSeoApiError).code).toBe("network");
    expect((err as Error).message).not.toContain("secret");
  });

  it("appels identiques simultanés : une seule requête", async () => {
    const { transport, ledger, deps } = setup();
    const [a, b] = await Promise.all([getSerpTop10(P, deps), getSerpTop10({ ...P, keyword: "logiciel immo" }, deps)]);
    expect(transport.calls).toHaveLength(1);
    expect(ledger.entries).toHaveLength(1);
    expect(a).toBe(b);
  });
});

describe("peekSerpTop10 (devis du brief)", () => {
  const target = keywordCacheTarget("logiciel immo", { format: "brief-top10" });
  const rows = [{ position: 1, url: "https://a.fr/", domain: "a.fr", title: "A", description: null }];

  it("relevé frais : lu sans appel ni dépense ; périmé ou illisible : null", async () => {
    const cache = createMemorySerpTopCache();
    expect(await peekSerpTop10(P, { cache, now: () => NOW })).toBeNull();
    await cache.put(target, 2250, "fr", { payload: { v: 1, rows, peopleAlsoAsk: ["Quel prix ?"] }, itemCount: 1, collectedAt: NOW });
    const hit = await peekSerpTop10(P, { cache, now: () => NOW });
    expect(hit).toMatchObject({ keyword: "logiciel immo", rows, fromCache: true, costUsd: 0, collectedAt: NOW.toISOString(), peopleAlsoAsk: ["Quel prix ?"] });
    expect(await peekSerpTop10(P, { cache, now: () => new Date(NOW.getTime() + 31 * 86_400_000) })).toBeNull();
    await cache.put(target, 2250, "fr", { payload: { v: 2 }, itemCount: 0, collectedAt: NOW });
    expect(await peekSerpTop10(P, { cache, now: () => NOW })).toBeNull();
  });

  it("mot-clé vide : null", async () => {
    expect(await peekSerpTop10({ ...P, keyword: "  " }, { cache: createMemorySerpTopCache(), now: () => NOW })).toBeNull();
  });
});

describe("createPrismaSerpTopCache", () => {
  it("utilise la clé unique composite avec le kind de la recherche de mots-clés ; charge illisible = absente", async () => {
    const calls: unknown[] = [];
    let stored = "{ pas du json";
    const fake: SerpCachePrismaLike = {
      seoLabsCache: {
        async findUnique(args) {
          calls.push(args);
          return { payload: stored, collectedAt: NOW };
        },
        async upsert(args) {
          calls.push(args);
          stored = args.create.payload;
        },
      },
    };
    const cache = createPrismaSerpTopCache(fake);
    expect(await cache.get("t", 2250, "fr")).toBeNull();
    expect(calls[0]).toEqual({ where: { kind_target_locationCode_languageCode: { kind: LABS_CACHE_KINDS.serp, target: "t", locationCode: 2250, languageCode: "fr" } } });
    await cache.put("t", 2250, "fr", { payload: { v: 1 }, itemCount: 0, collectedAt: NOW });
    expect(await cache.get("t", 2250, "fr")).toEqual({ payload: { v: 1 }, collectedAt: NOW });
  });
});
