import { describe, expect, it } from "vitest";
import { DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { NOW, envelope, mockTransport, okTask } from "@/lib/dataforseo/test-helpers";
import { estimateKeywordOverviewCost, estimatePageMetricsCost, estimateSerpTop10Cost } from "./cost";
import type { LabsCallRequest, LabsCallResponse, LabsRunner } from "./engine-types";
import { BULK_TRAFFIC_RESULT, BULK_TRAFFIC_URLS } from "./fixtures/bulk-traffic";
import { OVERVIEW_RESULT } from "./fixtures/overview";
import { RANKED_RESULT } from "./fixtures/ranked";
import { SERP_RESULT } from "./fixtures/serp";
import { createCoreLabsClient } from "./labs-core";
import { createLabsRunner } from "./labs-runner";
import { estimateRankedCountCost } from "./ranked-cost";

const PLACE = { locationCode: 2250, languageCode: "fr" };

function fakeRunner(respond: (req: LabsCallRequest, index: number) => LabsCallResponse) {
  const requests: LabsCallRequest[] = [];
  const runner: LabsRunner = {
    async call(req) {
      requests.push(req);
      return respond(req, requests.length - 1);
    },
  };
  return { runner, requests };
}

describe("createCoreLabsClient (runner simulé)", () => {
  it("overview : corps, chemin, service, estimation et lecture", async () => {
    const { runner, requests } = fakeRunner(() => ({ result: OVERVIEW_RESULT, costUsd: 0.0123, taskId: "t" }));
    const client = createCoreLabsClient(runner, { now: () => NOW });
    const res = await client.overview({ ...PLACE, keyword: "  Logiciel  Facturation " });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      id: "keyword_overview",
      service: "labs_keyword_overview",
      path: "/dataforseo_labs/google/keyword_overview/live",
      body: { keywords: ["logiciel facturation"], location_code: 2250, language_code: "fr", include_serp_info: true },
      estimatedUsd: estimateKeywordOverviewCost(1).usd,
    });
    expect(res.costUsd).toBe(0.0123);
    expect(res.data).toMatchObject({ query: "logiciel facturation", volume: 1900, collectedAt: NOW.toISOString() });
  });

  it("overview : réponse vide donne une fiche aux chiffres nuls", async () => {
    const { runner } = fakeRunner(() => ({ result: undefined, costUsd: 0.012, taskId: null }));
    const res = await createCoreLabsClient(runner, { now: () => NOW }).overview({ ...PLACE, keyword: "x" });
    expect(res.data).toMatchObject({ volume: null, difficulty: null, trend: [], serpFeatures: [] });
  });

  it("serpTop10 : SERP live de profondeur 10", async () => {
    const { runner, requests } = fakeRunner(() => ({ result: SERP_RESULT, costUsd: 0.002, taskId: "t" }));
    const res = await createCoreLabsClient(runner).serpTop10({ ...PLACE, keyword: "Logiciel Facturation" });
    expect(requests[0]).toEqual({
      id: "serp_top10",
      service: "kw_serp_top10",
      path: "/serp/google/organic/live/advanced",
      body: { keyword: "logiciel facturation", location_code: 2250, language_code: "fr", se_domain: "google.fr", device: "desktop", os: "windows", depth: 10, resolve_poisoned_results: true, resolve_goto_urls: true },
      estimatedUsd: estimateSerpTop10Cost().usd,
    });
    expect(res.data).toHaveLength(10);
    expect(res.costUsd).toBe(0.002);
  });

  it("pageMetrics : un lot, aligné sur les urls", async () => {
    const { runner, requests } = fakeRunner(() => ({ result: BULK_TRAFFIC_RESULT, costUsd: 0.0125, taskId: "t" }));
    const res = await createCoreLabsClient(runner).pageMetrics({ ...PLACE, urls: BULK_TRAFFIC_URLS });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      id: "bulk_traffic_estimation",
      service: "kw_page_metrics",
      path: "/dataforseo_labs/google/bulk_traffic_estimation/live",
      body: { targets: BULK_TRAFFIC_URLS, location_code: 2250, language_code: "fr", item_types: ["organic"] },
      estimatedUsd: estimatePageMetricsCost(3).usd,
    });
    expect(res.data.map((p) => p.url)).toEqual(BULK_TRAFFIC_URLS);
    expect(res.data[0]?.estimatedTraffic).toBe(1234.5);
  });

  it("pageMetrics : découpe en lots de 1000 pages et additionne les coûts", async () => {
    const urls = Array.from({ length: 2500 }, (_, i) => `https://exemple.fr/p${i}`);
    const { runner, requests } = fakeRunner(() => ({ result: { items: [] }, costUsd: 0.1, taskId: "t" }));
    const res = await createCoreLabsClient(runner).pageMetrics({ ...PLACE, urls });
    expect(requests.map((r) => (r.body as { targets: string[] }).targets.length)).toEqual([1000, 1000, 500]);
    expect(requests[2]?.estimatedUsd).toBe(estimatePageMetricsCost(500).usd);
    expect(res.costUsd).toBeCloseTo(0.3, 6);
    expect(res.data).toHaveLength(2500);
    expect(res.data.every((p) => p.estimatedTraffic === null)).toBe(true);
  });

  it("pageMetrics : liste vide, aucun appel, coût 0", async () => {
    const { runner, requests } = fakeRunner(() => ({ result: undefined, costUsd: 1, taskId: null }));
    expect(await createCoreLabsClient(runner).pageMetrics({ ...PLACE, urls: [] })).toEqual({ data: [], costUsd: 0 });
    expect(requests).toHaveLength(0);
  });

  it("rankedKeywordCount : URL complète envoyée telle quelle", async () => {
    const { runner, requests } = fakeRunner(() => ({ result: RANKED_RESULT, costUsd: 0.0121, taskId: "t" }));
    const url = "https://WWW.Exemple-A.com/a/page?x=1";
    const res = await createCoreLabsClient(runner).rankedKeywordCount({ ...PLACE, url });
    expect(requests[0]).toMatchObject({
      service: "kw_ranked_count",
      path: "/dataforseo_labs/google/ranked_keywords/live",
      body: { target: url, location_code: 2250, language_code: "fr", limit: 1 },
      estimatedUsd: estimateRankedCountCost(1).usd,
    });
    expect(res).toEqual({ data: 342, costUsd: 0.0121 });
  });

  it("rankedKeywordCount : réponse vide donne null", async () => {
    const { runner } = fakeRunner(() => ({ result: undefined, costUsd: 0.012, taskId: null }));
    const res = await createCoreLabsClient(runner).rankedKeywordCount({ ...PLACE, url: "https://a.fr/x" });
    expect(res.data).toBeNull();
  });
});

describe("createCoreLabsClient (runner réel, transport simulé)", () => {
  it("enregistre les coûts réels par service et envoie les bons chemins", async () => {
    const results: Record<string, unknown> = {
      "/dataforseo_labs/google/keyword_overview/live": OVERVIEW_RESULT,
      "/serp/google/organic/live/advanced": SERP_RESULT,
      "/dataforseo_labs/google/bulk_traffic_estimation/live": BULK_TRAFFIC_RESULT,
      "/dataforseo_labs/google/ranked_keywords/live": RANKED_RESULT,
    };
    const transport = mockTransport((req) => envelope([okTask([results[req.path]], { cost: 0.02 })]));
    const ledger = createMemorySpendLedger();
    const client = createCoreLabsClient(createLabsRunner({ transport, ledger, now: () => NOW }), { now: () => NOW });

    await client.overview({ ...PLACE, keyword: "A B" });
    await client.serpTop10({ ...PLACE, keyword: "A B" });
    await client.pageMetrics({ ...PLACE, urls: BULK_TRAFFIC_URLS });
    await client.rankedKeywordCount({ ...PLACE, url: "https://exemple-a.com/a" });

    expect(transport.calls.map((c) => c.path)).toEqual(Object.keys(results));
    expect(transport.calls[0]?.body).toEqual([
      { keywords: ["a b"], location_code: 2250, language_code: "fr", include_serp_info: true },
    ]);
    expect(ledger.entries.map((e) => e.service)).toEqual(["labs_keyword_overview", "kw_serp_top10", "kw_page_metrics", "kw_ranked_count"]);
    expect(ledger.entries.every((e) => e.costUsd === 0.02)).toBe(true);
  });

  it("plafond atteint : rien n'est envoyé", async () => {
    const transport = mockTransport(() => envelope([okTask([{}])]));
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 29.999, at: NOW }]);
    const client = createCoreLabsClient(createLabsRunner({ transport, ledger, monthlyCapUsd: 30, now: () => NOW }));
    await expect(client.overview({ ...PLACE, keyword: "a" })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    expect(transport.calls).toHaveLength(0);
  });

  it("réponse vide : fiche aux chiffres nuls, coût de repli compté", async () => {
    const transport = mockTransport(() => envelope([okTask([], { cost: undefined })]));
    const ledger = createMemorySpendLedger();
    const client = createCoreLabsClient(createLabsRunner({ transport, ledger, now: () => NOW }), { now: () => NOW });
    const res = await client.overview({ ...PLACE, keyword: "a" });
    expect(res.data.volume).toBeNull();
    expect(res.costUsd).toBe(estimateKeywordOverviewCost(1).usd);
    expect(ledger.entries).toHaveLength(1);
  });
});
