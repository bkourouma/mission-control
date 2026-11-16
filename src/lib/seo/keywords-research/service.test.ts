import { describe, expect, it } from "vitest";
import { roundUsd } from "@/lib/dataforseo/config";
import { DataForSeoApiError, DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { NOW } from "@/lib/dataforseo/test-helpers";
import { createMemoryKeywordCache } from "./cache";
import { estimateIdeasCost, estimateKeywordOverviewCost, estimatePageMetricsCost, estimateSerpTop10Cost, keywordCacheTarget, LABS_CACHE_KINDS } from "./cost";
import type { Billed, KeywordLabsClient, PageMetric } from "./engine-types";
import { estimateRankedCountCost } from "./ranked-cost";
import { CodedHttpError } from "./route-helpers";
import { createKeywordEngine } from "./service";
import type { KeywordIdea, KeywordOverview, SerpOverviewRow } from "./types";

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const PLACE = { locationCode: 2250, languageCode: "fr" };
const REQ = { query: "Chaussures  Running", ...PLACE };
const KW = "chaussures running";

const OVERVIEW: KeywordOverview = {
  query: KW,
  ...PLACE,
  volume: 1000,
  globalVolume: null,
  trend: [],
  difficulty: 40,
  difficultyLevel: "doable",
  intent: null,
  cpc: 0.5,
  competition: 0.3,
  serpFeatures: [],
  trafficPotential: null,
  parentTopic: "course à pied",
  collectedAt: NOW.toISOString(),
};

const row = (position: number): SerpOverviewRow => ({
  position,
  url: `https://site${position}.fr/page`,
  domain: `site${position}.fr`,
  title: `Titre ${position}`,
  estimatedTraffic: null,
  keywordsCount: null,
});

const idea = (keyword: string): KeywordIdea => ({
  keyword,
  volume: 100,
  difficulty: null,
  difficultyLevel: null,
  intent: null,
  cpc: null,
  competition: null,
  wordCount: keyword.split(" ").length,
  serpFeatures: [],
});

interface Fake {
  client: KeywordLabsClient;
  calls: string[];
  /** Coûts réels renvoyés (différents des devis). */
  costs: { overview: number; serp: number; pages: number; ranked: number; ideas: number };
  /** Lève une erreur au n-ième appel (1 = premier) de la méthode. */
  failOn: { method: string; nth: number; error: Error } | null;
  /** Pages sans nombre de mots-clés après `pageMetrics`. */
  metricsKeywordsCount: number | null;
  lastIdeasRequest: unknown;
}

function fakeClient(): Fake {
  const fake: Fake = {
    calls: [],
    costs: { overview: 0.0105, serp: 0.0021, pages: 0.0131, ranked: 0.0123, ideas: 0.0777 },
    failOn: null,
    metricsKeywordsCount: null,
    lastIdeasRequest: null,
    client: null as unknown as KeywordLabsClient,
  };
  const enter = (method: string) => {
    fake.calls.push(method);
    if (fake.failOn && fake.failOn.method === method && fake.calls.filter((c) => c === method).length === fake.failOn.nth) throw fake.failOn.error;
  };
  const billed = async <T,>(data: T, costUsd: number): Promise<Billed<T>> => {
    await Promise.resolve();
    return { data, costUsd };
  };
  fake.client = {
    async overview() {
      enter("overview");
      return billed(OVERVIEW, fake.costs.overview);
    },
    async serpTop10() {
      enter("serpTop10");
      return billed([3, 1, 2].map(row), fake.costs.serp);
    },
    async pageMetrics(p) {
      enter("pageMetrics");
      const metrics: PageMetric[] = p.urls.map((url, i) => ({ url, estimatedTraffic: 1000 - i * 100, keywordsCount: fake.metricsKeywordsCount }));
      return billed(metrics, fake.costs.pages);
    },
    async rankedKeywordCount() {
      enter("rankedKeywordCount");
      return billed(42, fake.costs.ranked);
    },
    async ideas(p) {
      enter("ideas");
      fake.lastIdeasRequest = p;
      return billed({ ideas: [idea("chaussures running homme"), idea("running chaussures"), idea("chaussures de ville"), idea("comment choisir ses chaussures running")], total: 5000 }, fake.costs.ideas);
    },
  };
  return fake;
}

function setup(opts: { client?: boolean; capUsd?: number; spentUsd?: number } = {}) {
  const fake = fakeClient();
  const cache = createMemoryKeywordCache();
  const ledger = createMemorySpendLedger(opts.spentUsd ? [{ service: "x", costUsd: opts.spentUsd, at: NOW }] : []);
  let clock = NOW;
  const engine = createKeywordEngine({
    client: opts.client === false ? null : fake.client,
    cache,
    ledger,
    now: () => clock,
    capUsd: opts.capUsd,
  });
  return { fake, cache, ledger, engine, setNow: (d: Date) => (clock = d) };
}

const run = { execute: true, refresh: false } as const;
const peek = { execute: false, refresh: false } as const;
const overviewCost = estimateKeywordOverviewCost(1).usd;
const serpCost = estimateSerpTop10Cost().usd;
const pagesCost = estimatePageMetricsCost(10).usd;

describe("fiche complète (card)", () => {
  it("fait 3 appels, remplit le cache et fusionne le trafic", async () => {
    const { fake, engine, cache } = setup();
    const env = await engine.card({ ...REQ, ...run });
    expect(fake.calls).toEqual(["overview", "serpTop10", "pageMetrics"]);
    expect(env.status).toBe("ready");
    expect(env.fromCache).toBe(false);
    expect(env.chargedUsd).toBe(roundUsd(fake.costs.overview + fake.costs.serp + fake.costs.pages));
    expect(env.message).toBeNull();
    expect(env.data?.serp.rows.map((r) => r.position)).toEqual([1, 2, 3]);
    expect(env.data?.serp.rows[0].estimatedTraffic).not.toBeNull();
    expect(env.data?.overview.parentTopic).toBe("course à pied");
    // trafficPotential = trafic estimé de la page en position 1
    expect(env.data?.overview.trafficPotential).toBe(env.data?.serp.rows[0].estimatedTraffic);
    expect(cache.rows.size).toBe(2);
    expect(env.dataDate).toBe("2026-10-21");
    expect(env.expiresAt).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString());
  });

  it("la seconde demande identique ne coûte rien", async () => {
    const { fake, engine } = setup();
    await engine.card({ ...REQ, ...run });
    fake.calls.length = 0;
    const env = await engine.card({ ...REQ, ...run });
    expect(fake.calls).toEqual([]);
    expect(env).toMatchObject({ status: "ready", fromCache: true, fresh: true, chargedUsd: null, dataDate: "2026-10-21" });
    // coût d'un rappel complet affiché pour « Actualiser »
    expect(env.estimateUsd).toBe(roundUsd(overviewCost + serpCost + pagesCost));
  });

  it("la date des données est la plus ancienne des deux parties", async () => {
    const { engine, cache } = setup();
    await engine.card({ ...REQ, ...run });
    const key = keywordCacheTarget(KW);
    const entry = await cache.get(LABS_CACHE_KINDS.overview, key, PLACE.locationCode, PLACE.languageCode);
    await cache.put(LABS_CACHE_KINDS.overview, key, PLACE.locationCode, PLACE.languageCode, { ...entry!, collectedAt: daysAgo(5) });
    const env = await engine.card({ ...REQ, ...peek });
    expect(env.dataDate).toBe(daysAgo(5).toISOString().slice(0, 10));
  });

  it("le devis détaille les parties et additionne les appels manquants", async () => {
    const { fake, engine } = setup();
    const env = await engine.card({ ...REQ, ...peek });
    expect(fake.calls).toEqual([]);
    expect(env).toMatchObject({ status: "needs_call", data: null, chargedUsd: null });
    expect(env.estimateParts.map((p) => p.label)).toEqual(["Fiche du mot-clé", "Dix premiers résultats", "Trafic des pages"]);
    expect(env.estimateUsd).toBe(roundUsd(overviewCost + serpCost + pagesCost));
    expect(env.message).toContain("Aucune donnée en cache");
  });

  it("le devis ne compte que les appels manquants", async () => {
    const { fake, engine } = setup();
    await engine.overview({ ...REQ, ...run });
    fake.calls.length = 0;
    const env = await engine.card({ ...REQ, ...peek });
    expect(env.estimateUsd).toBe(roundUsd(serpCost + pagesCost));
    expect(env.data).toBeNull();
    await engine.card({ ...REQ, ...run });
    expect(fake.calls).toEqual(["serpTop10", "pageMetrics"]);
  });
});

describe("durée du cache", () => {
  it("29 jours : valable ; 30 jours : périmé", async () => {
    const { fake, engine, setNow } = setup();
    await engine.overview({ ...REQ, ...run });
    fake.calls.length = 0;

    setNow(new Date(NOW.getTime() + 29 * DAY));
    const valid = await engine.overview({ ...REQ, ...peek });
    expect(valid).toMatchObject({ status: "ready", fresh: true });

    setNow(new Date(NOW.getTime() + 30 * DAY));
    const stale = await engine.overview({ ...REQ, ...peek });
    expect(stale.status).toBe("needs_call");
    expect(stale.fresh).toBe(false);
    expect(stale.data).not.toBeNull(); // données périmées affichables
    expect(stale.message).toContain("plus de 30 jours");
    expect(fake.calls).toEqual([]);

    await engine.overview({ ...REQ, ...run });
    expect(fake.calls).toEqual(["overview"]);
  });
});

describe("forçage et devis", () => {
  it("refresh refait tout malgré le cache, coût rappelé dans le devis", async () => {
    const { fake, engine } = setup();
    await engine.card({ ...REQ, ...run });
    fake.calls.length = 0;
    const env = await engine.card({ ...REQ, execute: true, refresh: true });
    expect(fake.calls).toEqual(["overview", "serpTop10", "pageMetrics"]);
    expect(env.fromCache).toBe(false);
    expect(env.chargedUsd).not.toBeNull();
  });

  it("refresh sans execute : simple lecture", async () => {
    const { fake, engine } = setup();
    await engine.card({ ...REQ, ...run });
    fake.calls.length = 0;
    const env = await engine.card({ ...REQ, execute: false, refresh: true });
    expect(env.status).toBe("ready");
    expect(fake.calls).toEqual([]);
  });

  it("execute faux n'appelle jamais le client", async () => {
    const { fake, engine } = setup();
    for (const env of [await engine.overview({ ...REQ, ...peek }), await engine.serp({ ...REQ, ...peek }), await engine.ideas({ ...REQ, ...peek, mode: "broad" })]) {
      expect(env.status).toBe("needs_call");
      expect(env.estimateUsd).toBeGreaterThan(0);
    }
    expect(fake.calls).toEqual([]);
  });
});

describe("plafond, configuration et garde-fou", () => {
  it("plafond atteint avant tout appel : aucun appel, état renvoyé tel quel", async () => {
    const { fake, engine } = setup({ capUsd: 1, spentUsd: 0.995 });
    const env = await engine.card({ ...REQ, ...run });
    expect(fake.calls).toEqual([]);
    expect(env.status).toBe("cap_reached");
    expect(env.data).toBeNull();
    expect(env.chargedUsd).toBeNull();
    expect(env.message).toContain("plafond mensuel");
    expect(env.spend).toMatchObject({ capUsd: 1, configured: true });
  });

  it("plafond atteint entre deux appels : le premier reste en cache et n'est pas repayé", async () => {
    const { fake, engine, cache } = setup();
    fake.failOn = {
      method: "serpTop10",
      nth: 1,
      error: new DataForSeoCapReachedError({ spentUsd: 4.99, capUsd: 5, estimatedUsd: 0.002, month: "2026-10" }),
    };
    const env = await engine.card({ ...REQ, ...run });
    expect(env.status).toBe("cap_reached");
    expect(env.data).toBeNull();
    expect(env.chargedUsd).toBe(fake.costs.overview);
    expect(cache.rows.size).toBe(1);
    expect(env.estimateUsd).toBe(roundUsd(serpCost + pagesCost));

    fake.failOn = null;
    fake.calls.length = 0;
    const next = await engine.card({ ...REQ, ...run });
    expect(fake.calls).toEqual(["serpTop10", "pageMetrics"]); // la fiche n'est pas refaite
    expect(next.status).toBe("ready");
    expect(next.chargedUsd).toBe(roundUsd(fake.costs.serp + fake.costs.pages));
  });

  it("client nul : not_configured, rien n'est exécuté ; un cache complet reste lisible", async () => {
    const withClient = setup();
    await withClient.engine.overview({ ...REQ, ...run });

    const { engine, cache } = setup({ client: false });
    const env = await engine.overview({ ...REQ, ...run });
    expect(env.status).toBe("not_configured");
    expect(env.data).toBeNull();
    expect(env.message).toContain("DATAFORSEO_LOGIN");
    expect(env.message).toContain("DATAFORSEO_PASSWORD");
    expect(env.spend.configured).toBe(false);

    // même cache, client absent : la lecture marche
    const reader = createKeywordEngine({ client: null, cache: withClient.cache, ledger: createMemorySpendLedger(), now: () => NOW });
    expect((await reader.overview({ ...REQ, ...peek })).status).toBe("ready");
    expect(cache.rows.size).toBe(0);
  });

  it("maxCostUsd : le devis a changé → 409 cost_changed, rien n'est exécuté", async () => {
    const { fake, engine } = setup();
    const err = await engine.overview({ ...REQ, ...run, maxCostUsd: 0.001 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CodedHttpError);
    expect(err).toMatchObject({ status: 409, code: "cost_changed" });
    expect((err as Error).message).toContain("relancez-la pour voir le nouveau devis");
    expect(fake.calls).toEqual([]);

    const ok = await engine.overview({ ...REQ, ...run, maxCostUsd: overviewCost });
    expect(ok.status).toBe("ready");
  });
});

describe("dix premiers résultats par niveaux", () => {
  it("complète urls → traffic → counts sans repayer", async () => {
    const { fake, engine } = setup();
    const urls = await engine.serp({ ...REQ, ...run, detail: "urls" });
    expect(fake.calls).toEqual(["serpTop10"]);
    expect(urls.data?.rows[0].estimatedTraffic).toBeNull();

    // niveau suffisant : traffic demandé, urls en cache → seul pageMetrics est appelé
    fake.calls.length = 0;
    const peekTraffic = await engine.serp({ ...REQ, ...peek, detail: "traffic" });
    expect(peekTraffic).toMatchObject({ status: "needs_call", data: null });
    expect(peekTraffic.estimateUsd).toBe(pagesCost);
    expect(peekTraffic.message).toContain("incomplètes");
    const traffic = await engine.serp({ ...REQ, ...run, detail: "traffic" });
    expect(fake.calls).toEqual(["pageMetrics"]);
    expect(traffic.data?.rows[0].estimatedTraffic).toBe(1000);

    // counts : une requête par ligne encore sans nombre de mots-clés
    fake.calls.length = 0;
    const quote = await engine.serp({ ...REQ, ...peek, detail: "counts" });
    expect(quote.estimateUsd).toBe(estimateRankedCountCost(3).usd);
    const counts = await engine.serp({ ...REQ, ...run, detail: "counts" });
    expect(fake.calls).toEqual(["rankedKeywordCount", "rankedKeywordCount", "rankedKeywordCount"]);
    expect(counts.data?.rows.map((r) => r.keywordsCount)).toEqual([42, 42, 42]);
    expect(counts.chargedUsd).toBe(roundUsd(3 * fake.costs.ranked));

    // un niveau inférieur est servi par un cache de niveau supérieur
    fake.calls.length = 0;
    const lower = await engine.serp({ ...REQ, ...run, detail: "urls" });
    expect(lower.status).toBe("ready");
    expect(lower.fromCache).toBe(true);
    expect(fake.calls).toEqual([]);
  });

  it("ne compte pas les pages dont le nombre de mots-clés est déjà connu", async () => {
    const { fake, engine } = setup();
    fake.metricsKeywordsCount = 500;
    await engine.serp({ ...REQ, ...run, detail: "traffic" });
    fake.calls.length = 0;
    const env = await engine.serp({ ...REQ, ...run, detail: "counts" });
    expect(fake.calls).toEqual([]);
    expect(env.status).toBe("ready");
  });

  it("par défaut le niveau est traffic", async () => {
    const { fake, engine } = setup();
    await engine.serp({ ...REQ, ...run });
    expect(fake.calls).toEqual(["serpTop10", "pageMetrics"]);
  });

  it("un cache de niveau inférieur périmé est refait en entier", async () => {
    const { fake, engine, setNow } = setup();
    await engine.serp({ ...REQ, ...run, detail: "urls" });
    setNow(new Date(NOW.getTime() + 31 * DAY));
    fake.calls.length = 0;
    await engine.serp({ ...REQ, ...run, detail: "traffic" });
    expect(fake.calls).toEqual(["serpTop10", "pageMetrics"]);
  });

  it("invalide et refait un cache corrompu contenant google.com comme domaine (Recommandation 6)", async () => {
    const { fake, engine, cache } = setup();
    // On simule une entrée de cache corrompue contenant "google.com" comme domaine
    const corruptedRows = [
      { position: 1, url: "https://www.google.com/goto?url=CAES123", domain: "google.com", title: "Site Sans Marque", estimatedTraffic: null, keywordsCount: null },
    ];
    await cache.put("serp", "chaussures-running", 2250, "fr", {
      collectedAt: NOW,
      itemCount: 1,
      payload: { v: 1, detail: "urls", rows: corruptedRows },
    });

    fake.calls.length = 0;
    const res = await engine.serp({ ...REQ, ...run, detail: "urls" });
    // Le cache corrompu a été ignoré, l'appel à serpTop10 a été relancé
    expect(fake.calls).toEqual(["serpTop10"]);
    expect(res.fromCache).toBe(false);
  });

  it("un plafond atteint au milieu des comptages garde les pages déjà comptées", async () => {
    const { fake, engine } = setup();
    await engine.serp({ ...REQ, ...run, detail: "traffic" });
    fake.calls.length = 0;
    fake.failOn = {
      method: "rankedKeywordCount",
      nth: 3,
      error: new DataForSeoCapReachedError({ spentUsd: 4.99, capUsd: 5, estimatedUsd: 0.012, month: "2026-10" }),
    };
    const env = await engine.serp({ ...REQ, ...run, detail: "counts" });
    expect(env.status).toBe("cap_reached");
    expect(env.chargedUsd).toBe(roundUsd(2 * fake.costs.ranked));

    fake.failOn = null;
    fake.calls.length = 0;
    await engine.serp({ ...REQ, ...run, detail: "counts" });
    expect(fake.calls).toEqual(["rankedKeywordCount"]); // seule la dernière page
  });
});

describe("idées", () => {
  it("large puis expression : même appel brut, même cache, filtre local", async () => {
    const { fake, engine, cache } = setup();
    const broad = await engine.ideas({ ...REQ, ...run, mode: "broad" });
    expect(fake.calls).toEqual(["ideas"]);
    expect(broad.data?.ideas.map((i) => i.keyword)).toEqual(["chaussures running homme", "running chaussures", "comment choisir ses chaussures running"]);
    expect(broad.data).toMatchObject({ total: 5000, fromCache: false, actualCostUsd: fake.costs.ideas, estimatedCostUsd: estimateIdeasCost("broad", 700).usd });

    const phrase = await engine.ideas({ ...REQ, ...run, mode: "phrase" });
    expect(fake.calls).toEqual(["ideas"]); // aucun nouvel appel
    expect(phrase.data?.ideas.map((i) => i.keyword)).toEqual(["chaussures running homme", "comment choisir ses chaussures running"]);
    expect(phrase.data).toMatchObject({ fromCache: true, actualCostUsd: 0, total: 5000 });
    expect(phrase.chargedUsd).toBeNull();
    expect(phrase.status).toBe("ready");
    expect(cache.rows.size).toBe(1);
    // le cache garde les idées brutes
    const raw = [...cache.rows.values()][0].payload as { v: number; ideas: unknown[] };
    expect(raw.v).toBe(1);
    expect(raw.ideas).toHaveLength(4);
  });

  it("la limite fait partie de la cible : 100 ≠ 700", async () => {
    const { fake, engine } = setup();
    await engine.ideas({ ...REQ, ...run, mode: "broad", limit: 100 });
    await engine.ideas({ ...REQ, ...run, mode: "broad" });
    expect(fake.calls).toEqual(["ideas", "ideas"]);
    const small = await engine.ideas({ ...REQ, ...peek, mode: "broad", limit: 100 });
    expect(small.status).toBe("ready");
    expect(small.estimateUsd).toBe(estimateIdeasCost("broad", 100).usd);
    expect(fake.lastIdeasRequest).toMatchObject({ limit: 700 });
  });

  it("bride la limite dans [1, 1000]", async () => {
    const { fake, engine } = setup();
    await engine.ideas({ ...REQ, ...run, mode: "related", limit: 99_999 });
    expect(fake.lastIdeasRequest).toMatchObject({ limit: 1000, call: "related_keywords", seed: KW });
  });

  it("chaque mode du fournisseur a son appel et son cache", async () => {
    const { fake, engine, cache } = setup();
    await engine.ideas({ ...REQ, ...run, mode: "suggestions" });
    expect(fake.lastIdeasRequest).toMatchObject({ call: "keyword_suggestions" });
    expect(fake.lastIdeasRequest).not.toHaveProperty("questionsOnly");
    await engine.ideas({ ...REQ, ...run, mode: "questions" });
    expect(fake.lastIdeasRequest).toMatchObject({ call: "keyword_suggestions", questionsOnly: true });
    await engine.ideas({ ...REQ, ...run, mode: "related" });
    expect(fake.calls).toEqual(["ideas", "ideas", "ideas"]);
    expect(cache.rows.size).toBe(3);
    const questions = await engine.ideas({ ...REQ, ...peek, mode: "questions" });
    expect(questions.data?.ideas.map((i) => i.keyword)).toEqual(["comment choisir ses chaussures running"]);
  });
});

describe("robustesse", () => {
  it("une charge de cache corrompue ou d'une autre version est absente", async () => {
    const { fake, engine, cache } = setup();
    const target = keywordCacheTarget(KW);
    for (const payload of ["n'importe quoi", { v: 2, overview: OVERVIEW }, { v: 1 }, { v: 1, overview: { volume: 1 } }]) {
      await cache.put(LABS_CACHE_KINDS.overview, target, PLACE.locationCode, PLACE.languageCode, { payload, itemCount: 1, collectedAt: NOW });
      const env = await engine.overview({ ...REQ, ...peek });
      expect(env).toMatchObject({ status: "needs_call", data: null });
    }
    await cache.put(LABS_CACHE_KINDS.serp, target, PLACE.locationCode, PLACE.languageCode, { payload: { v: 1, detail: "zzz", rows: [] }, itemCount: 0, collectedAt: NOW });
    expect((await engine.serp({ ...REQ, ...peek })).data).toBeNull();
    await cache.put(LABS_CACHE_KINDS.serp, target, PLACE.locationCode, PLACE.languageCode, { payload: { v: 1, detail: "urls", rows: [{ nope: 1 }] }, itemCount: 1, collectedAt: NOW });
    expect((await engine.serp({ ...REQ, ...peek, detail: "urls" })).data).toBeNull();
    expect(fake.calls).toEqual([]);

    const repaired = await engine.overview({ ...REQ, ...run });
    expect(repaired.status).toBe("ready");
    expect(fake.calls).toEqual(["overview"]);
  });

  it("deux demandes simultanées identiques = un seul appel client", async () => {
    const { fake, engine } = setup();
    const [a, b] = await Promise.all([engine.card({ ...REQ, ...run }), engine.card({ ...REQ, ...run })]);
    expect(fake.calls.filter((c) => c === "overview")).toHaveLength(1);
    expect(fake.calls.filter((c) => c === "serpTop10")).toHaveLength(1);
    expect(fake.calls.filter((c) => c === "pageMetrics")).toHaveLength(1);
    expect(a.status).toBe("ready");
    expect(b.status).toBe("ready");
    expect(b.data).toEqual(a.data);
    // un seul des deux a payé
    const charged = [a.chargedUsd, b.chargedUsd].filter((c) => c !== null);
    expect(charged).toHaveLength(1);
  });

  it("deux recherches d'idées simultanées = un seul appel", async () => {
    const { fake, engine } = setup();
    await Promise.all([engine.ideas({ ...REQ, ...run, mode: "broad" }), engine.ideas({ ...REQ, ...run, mode: "phrase" })]);
    expect(fake.calls).toEqual(["ideas"]);
  });

  it("une erreur de l'API n'est pas masquée, et le premier appel payé reste en cache", async () => {
    const { fake, engine, cache } = setup();
    const boom = new DataForSeoApiError("network", "DataForSEO est injoignable.", { retryable: true });
    fake.failOn = { method: "serpTop10", nth: 1, error: boom };
    await expect(engine.card({ ...REQ, ...run })).rejects.toBe(boom);
    expect(cache.rows.size).toBe(1);
  });

  it("chargedUsd = coûts réels renvoyés, pas le devis", async () => {
    const { fake, engine } = setup();
    fake.costs.overview = 0.5;
    const env = await engine.overview({ ...REQ, ...run });
    expect(env.chargedUsd).toBe(0.5);
    expect(env.estimateUsd).toBe(overviewCost); // le devis ne dépend pas du coût réel
    expect(env.chargedUsd).not.toBe(env.estimateUsd);
  });

  it("normalise le mot-clé : casse et espaces donnent la même entrée", async () => {
    const { fake, engine } = setup();
    await engine.overview({ ...REQ, query: "  CHAUSSURES   running ", ...run });
    await engine.overview({ ...REQ, ...run });
    expect(fake.calls).toEqual(["overview"]);
  });

  it("lieu et langue séparent les entrées du cache", async () => {
    const { fake, engine } = setup();
    await engine.overview({ ...REQ, ...run });
    await engine.overview({ ...REQ, locationCode: 2840, languageCode: "en", ...run });
    expect(fake.calls).toEqual(["overview", "overview"]);
  });
});
